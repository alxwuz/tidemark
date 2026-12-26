//! Tray / menu bar icon with the countdown.
//!
//! macOS shows text beside the icon. Windows cannot, so there the minutes are
//! drawn into the icon itself and the full time is in the tooltip.

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Wry};

use crate::timer::Status;
use crate::{act, show_main, Action, Snapshot};

pub struct Tray {
    icon: TrayIcon,
    clock: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
}

impl Tray {
    pub fn build(app: &AppHandle) -> tauri::Result<Tray> {
        let clock = MenuItem::with_id(app, "clock", "Tidemark", false, None::<&str>)?;
        let toggle = MenuItem::with_id(app, "toggle", "Start", true, None::<&str>)?;
        let skip = MenuItem::with_id(app, "skip", "Skip", true, None::<&str>)?;
        let reset = MenuItem::with_id(app, "reset", "Reset", true, None::<&str>)?;
        let show = MenuItem::with_id(app, "show", "Open Tidemark", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit Tidemark", true, None::<&str>)?;
        let line = PredefinedMenuItem::separator(app)?;
        let line2 = PredefinedMenuItem::separator(app)?;
        let menu = Menu::with_items(app, &[&clock, &line, &toggle, &skip, &reset, &line2, &show, &quit])?;

        let icon = TrayIconBuilder::with_id("main")
            .icon_templated(idle_icon())
            .tooltip("Tidemark")
            .menu(&menu)
            .show_menu_on_left_click(cfg!(target_os = "macos"))
            .on_menu_event(|app, event| match event.id().as_ref() {
                "toggle" => act(app, Action::Toggle),
                "skip" => act(app, Action::Skip),
                "reset" => act(app, Action::Reset),
                "show" => show_main(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if cfg!(target_os = "macos") {
                    return;
                }
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main(tray.app_handle());
                }
            })
            .build(app)?;
        Ok(Tray { icon, clock, toggle })
    }

    pub fn update(&self, s: &Snapshot) {
        let secs = s.shown_secs();
        let clock = format!("{}:{:02}", secs / 60, secs % 60);
        let line = format!("{}  {clock}", s.label());
        let active = s.status != Status::Idle;
        let _ = self.clock.set_text(&line);
        let _ = self.icon.set_tooltip(Some(&line));
        let _ = self.toggle.set_text(match s.status {
            Status::Running => "Pause",
            Status::Paused => "Resume",
            Status::Idle => "Start",
        });
        if cfg!(windows) {
            let icon = if active { minutes_icon(secs) } else { idle_icon() };
            let _ = self.icon.set_icon(Some(icon));
        } else {
            let _ = self.icon.set_title(Some(if active { clock.as_str() } else { "" }));
        }
    }
}

const SIZE: usize = 32;

/// Two tide lines in a ring. Drawn in white, which macOS recolours itself.
fn idle_icon() -> Image<'static> {
    paint(|x, y| {
        let (dx, dy) = (x - 16.0, y - 16.0);
        let r = (dx * dx + dy * dy).sqrt();
        let ring = 1.4 - (r - 13.0).abs();
        let wave = y - 17.0 - 1.8 * (x * 0.42).sin();
        let water = (wave + 0.5).min(12.5 - r);
        ring.max(water).clamp(0.0, 1.0)
    })
}

const DIGITS: [[u8; 5]; 10] = [
    [7, 5, 5, 5, 7],
    [2, 6, 2, 2, 7],
    [7, 1, 7, 4, 7],
    [7, 1, 7, 1, 7],
    [5, 5, 7, 1, 1],
    [7, 4, 7, 1, 7],
    [7, 4, 7, 5, 7],
    [7, 1, 2, 2, 2],
    [7, 5, 7, 5, 7],
    [7, 5, 7, 1, 7],
];

/// Whole minutes left, rounded up, so it reads 1 until the very end.
fn minutes_icon(secs: i64) -> Image<'static> {
    let text = ((secs + 59) / 60).min(999).to_string();
    let n = text.len();
    let cell = if n > 2 { 2 } else { 4 };
    let width = n * 3 * cell + (n - 1) * cell;
    let (left, top) = ((SIZE - width) / 2, (SIZE - 5 * cell) / 2);
    paint(|x, y| {
        let (x, y) = (x as usize, y as usize);
        if x < left || y < top || x >= left + width || y >= top + 5 * cell {
            return 0.0;
        }
        let (cx, cy) = ((x - left) / cell, (y - top) / cell);
        let digit = (text.as_bytes()[cx / 4] - b'0') as usize;
        let on = cx % 4 < 3 && DIGITS[digit][cy] >> (2 - cx % 4) & 1 == 1;
        f32::from(u8::from(on))
    })
}

fn paint(alpha: impl Fn(f32, f32) -> f32) -> Image<'static> {
    let mut px = Vec::with_capacity(SIZE * SIZE * 4);
    for y in 0..SIZE {
        for x in 0..SIZE {
            px.extend_from_slice(&[255, 255, 255, (alpha(x as f32, y as f32) * 255.0) as u8]);
        }
    }
    Image::new_owned(px, SIZE as u32, SIZE as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minute_icons_fit_for_every_length() {
        for secs in [0, 1, 60, 599, 25 * 60, 180 * 60, 99_999] {
            assert_eq!(minutes_icon(secs).rgba().len(), SIZE * SIZE * 4);
        }
    }
}
