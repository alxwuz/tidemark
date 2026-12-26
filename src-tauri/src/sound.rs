//! Session sounds, synthesised here so the app ships no audio files.

use std::f32::consts::TAU;
use std::sync::mpsc::{channel, Sender};
use std::time::Duration;

use rodio::{buffer::SamplesBuffer, OutputStreamBuilder, Sink};

const RATE: u32 = 44_100;

pub const NAMES: [&str; 5] = ["bell", "chimes", "marimba", "bowl", "wave"];

pub struct Player(Sender<(String, f32)>);

impl Player {
    /// The audio device is opened per sound, so plugging in headphones between
    /// sessions works and nothing is held open while the app is quiet.
    pub fn spawn() -> Self {
        let (tx, rx) = channel::<(String, f32)>();
        std::thread::spawn(move || {
            while let Ok(mut job) = rx.recv() {
                // Only the latest request matters when previewing quickly.
                while let Ok(newer) = rx.try_recv() {
                    job = newer;
                }
                let (name, volume) = job;
                let Some(samples) = render(&name) else { continue };
                let mut stream = match OutputStreamBuilder::open_default_stream() {
                    Ok(s) => s,
                    Err(e) => {
                        eprintln!("no audio output: {e}");
                        continue;
                    }
                };
                stream.log_on_drop(false);
                let sink = Sink::connect_new(stream.mixer());
                // Squared, because loudness is not heard linearly.
                sink.set_volume(volume * volume);
                sink.append(SamplesBuffer::new(1, RATE, samples));
                while !sink.empty() {
                    if let Ok(newer) = rx.recv_timeout(Duration::from_millis(40)) {
                        sink.stop();
                        if let Some(next) = render(&newer.0) {
                            let v = newer.1 * newer.1;
                            sink.set_volume(v);
                            sink.append(SamplesBuffer::new(1, RATE, next));
                        }
                    }
                }
            }
        });
        Player(tx)
    }

    pub fn play(&self, name: &str, volume: f32) {
        let _ = self.0.send((name.to_owned(), volume));
    }
}

/// Adds one struck note. Each partial is (frequency ratio, level, decay seconds).
fn strike(out: &mut [f32], at: f32, freq: f32, level: f32, partials: &[(f32, f32, f32)]) {
    let from = (at * RATE as f32) as usize;
    for (i, s) in out.iter_mut().skip(from).enumerate() {
        let t = i as f32 / RATE as f32;
        let attack = (t / 0.004).min(1.0);
        *s += partials
            .iter()
            .map(|(ratio, amp, decay)| amp * (TAU * freq * ratio * t).sin() * (-t / decay).exp())
            .sum::<f32>()
            * level
            * attack;
    }
}

fn render(name: &str) -> Option<Vec<f32>> {
    let secs = |s: f32| vec![0.0f32; (s * RATE as f32) as usize];
    let mut out;
    match name {
        "bell" => {
            const P: [(f32, f32, f32); 5] =
                [(0.5, 0.3, 1.6), (1.0, 1.0, 1.2), (1.19, 0.4, 0.8), (2.0, 0.35, 0.5), (2.74, 0.2, 0.25)];
            out = secs(3.4);
            strike(&mut out, 0.0, 587.33, 1.0, &P);
            strike(&mut out, 0.7, 440.0, 0.9, &P);
        }
        "chimes" => {
            const P: [(f32, f32, f32); 3] = [(1.0, 1.0, 0.9), (2.76, 0.35, 0.35), (5.4, 0.12, 0.12)];
            out = secs(3.2);
            for (i, f) in [784.0, 987.77, 1174.66, 1567.98].iter().enumerate() {
                strike(&mut out, i as f32 * 0.19, *f, 0.7, &P);
            }
        }
        "marimba" => {
            const P: [(f32, f32, f32); 3] = [(1.0, 1.0, 0.28), (3.93, 0.3, 0.07), (9.2, 0.08, 0.03)];
            out = secs(1.9);
            for (i, f) in [392.0, 523.25, 659.25, 523.25, 783.99].iter().enumerate() {
                strike(&mut out, i as f32 * 0.15, *f, 0.9, &P);
            }
        }
        "bowl" => {
            // Pairs of close partials beat against each other, like a real bowl.
            const P: [(f32, f32, f32); 5] =
                [(1.0, 1.0, 2.2), (1.006, 0.8, 2.2), (2.71, 0.5, 1.2), (2.72, 0.4, 1.2), (5.1, 0.15, 0.4)];
            out = secs(5.0);
            strike(&mut out, 0.0, 220.0, 0.8, &P);
        }
        "wave" => {
            out = secs(4.5);
            let (mut seed, mut low, mut lower) = (0x2545_f491u32, 0.0f32, 0.0f32);
            let n = out.len() as f32;
            for (i, s) in out.iter_mut().enumerate() {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let white = seed as f32 / u32::MAX as f32 * 2.0 - 1.0;
                let p = i as f32 / n;
                let swell = (std::f32::consts::PI * p.powf(0.6)).sin().max(0.0).powi(2);
                let cut = 0.015 + 0.13 * swell;
                low += (white - low) * cut;
                lower += (low - lower) * cut;
                *s = lower * swell;
            }
        }
        _ => return None,
    }
    let peak = out.iter().fold(0.0f32, |m, s| m.max(s.abs())).max(1e-6);
    let fade = RATE as usize / 5;
    let len = out.len();
    for (i, s) in out.iter_mut().enumerate() {
        *s *= 0.85 / peak * ((len - i) as f32 / fade as f32).min(1.0);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_sound_is_audible_and_never_clips() {
        for name in NAMES {
            let s = render(name).unwrap();
            let peak = s.iter().fold(0.0f32, |m, v| m.max(v.abs()));
            assert!((0.5..=0.86).contains(&peak), "{name}: {peak}");
            assert!(s.last().unwrap().abs() < 0.01, "{name} ends with a click");
        }
        assert!(render("none").is_none());
    }
}
