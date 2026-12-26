use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::timer::Plan;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Tuning {
    pub dim: f32,
    pub blur: f32,
    pub speed: f32,
}

impl Default for Tuning {
    fn default() -> Self {
        Tuning { dim: 0.1, blur: 0.0, speed: 1.0 }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Motion {
    System,
    Full,
    Reduced,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BreakMusic {
    Keep,
    Lower,
    Pause,
}

/// Unknown fields are ignored and missing ones take defaults, so settings
/// saved by other versions still load.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub focus_min: u32,
    pub short_min: u32,
    pub long_min: u32,
    pub rounds: u32,
    pub auto_breaks: bool,
    pub auto_focus: bool,

    pub notify: bool,
    pub sound: String,
    pub sound_volume: f32,

    pub close_to_tray: bool,
    pub shortcuts_on: bool,
    pub shortcut_toggle: String,
    pub shortcut_skip: String,
    pub shortcut_mini: String,

    pub focus_bg: String,
    pub break_bg: Option<String>,
    pub tuning: HashMap<String, Tuning>,
    pub fps_cap: u32,
    pub motion: Motion,

    pub music_open: bool,
    pub music_compact: bool,
    pub music_volume: f32,
    pub music_on_break: BreakMusic,
    /// Position as a share of the free space, so it holds when resized.
    pub music_x: f32,
    pub music_y: f32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            focus_min: 25,
            short_min: 5,
            long_min: 15,
            rounds: 4,
            auto_breaks: false,
            auto_focus: false,
            notify: true,
            sound: "bell".into(),
            sound_volume: 0.7,
            close_to_tray: false,
            shortcuts_on: true,
            shortcut_toggle: "CmdOrCtrl+Alt+Space".into(),
            shortcut_skip: "CmdOrCtrl+Alt+S".into(),
            shortcut_mini: "CmdOrCtrl+Alt+M".into(),
            focus_bg: "scene:ocean".into(),
            break_bg: None,
            tuning: HashMap::new(),
            fps_cap: 60,
            motion: Motion::System,
            music_open: false,
            music_compact: false,
            music_volume: 0.6,
            music_on_break: BreakMusic::Keep,
            music_x: 1.0,
            music_y: 1.0,
        }
    }
}

fn unit(v: f32, fallback: f32) -> f32 {
    if v.is_finite() { v.clamp(0.0, 1.0) } else { fallback }
}

impl Settings {
    pub fn sanitized(mut self) -> Self {
        self.focus_min = self.focus_min.clamp(1, 180);
        self.short_min = self.short_min.clamp(1, 60);
        self.long_min = self.long_min.clamp(1, 120);
        self.rounds = self.rounds.clamp(1, 12);
        self.sound_volume = unit(self.sound_volume, 0.7);
        self.music_volume = unit(self.music_volume, 0.6);
        self.music_x = unit(self.music_x, 1.0);
        self.music_y = unit(self.music_y, 1.0);
        if ![0, 30, 60].contains(&self.fps_cap) {
            self.fps_cap = 60;
        }
        for t in self.tuning.values_mut() {
            t.dim = unit(t.dim, 0.1).min(0.9);
            t.blur = unit(t.blur, 0.0);
            t.speed = if t.speed.is_finite() { t.speed.clamp(0.25, 2.0) } else { 1.0 };
        }
        self
    }

    pub fn plan(&self) -> Plan {
        Plan {
            focus_ms: self.focus_min as i64 * 60_000,
            short_ms: self.short_min as i64 * 60_000,
            long_ms: self.long_min as i64 * 60_000,
            rounds: self.rounds,
            auto_breaks: self.auto_breaks,
            auto_focus: self.auto_focus,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_or_partial_settings_still_load() {
        let s: Settings = serde_json::from_str(r#"{"focus_min":40,"gone":1}"#).unwrap();
        assert_eq!((s.focus_min, s.short_min), (40, 5));
    }

    #[test]
    fn out_of_range_values_are_clamped() {
        let s = Settings { focus_min: 0, rounds: 99, fps_cap: 7, ..Default::default() }.sanitized();
        assert_eq!((s.focus_min, s.rounds, s.fps_cap), (1, 12, 60));
    }
}
