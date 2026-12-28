//! Pure timer logic. Every method takes the current wall-clock time, so the
//! remaining time always comes from timestamps and survives sleep.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Focus,
    ShortBreak,
    LongBreak,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Idle,
    Running,
    Paused,
}

#[derive(Clone, Copy, Debug)]
pub struct Plan {
    pub focus_ms: i64,
    pub short_ms: i64,
    pub long_ms: i64,
    pub rounds: u32,
    pub auto_breaks: bool,
    pub auto_focus: bool,
}

impl Plan {
    fn duration(&self, phase: Phase) -> i64 {
        match phase {
            Phase::Focus => self.focus_ms,
            Phase::ShortBreak => self.short_ms,
            Phase::LongBreak => self.long_ms,
        }
    }
}

/// A session that just ended, by running out or by being skipped.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ended {
    pub phase: Phase,
    pub started_at: i64,
    pub ended_at: i64,
    pub active_ms: i64,
    pub completed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Timer {
    pub phase: Phase,
    pub status: Status,
    pub duration_ms: i64,
    /// Only meaningful while running.
    ends_at: i64,
    /// Only meaningful while idle or paused.
    left_ms: i64,
    started_at: i64,
    /// Focus rounds finished or skipped since the last long break.
    pub done_in_cycle: u32,
}

impl Timer {
    pub fn new(plan: &Plan) -> Self {
        Timer {
            phase: Phase::Focus,
            status: Status::Idle,
            duration_ms: plan.focus_ms,
            ends_at: 0,
            left_ms: plan.focus_ms,
            started_at: 0,
            done_in_cycle: 0,
        }
    }

    /// Clamped to the session length, so a system clock moved backwards can
    /// never show more time than the session has.
    pub fn remaining(&self, now: i64) -> i64 {
        let left = match self.status {
            Status::Running => self.ends_at - now,
            _ => self.left_ms,
        };
        left.clamp(0, self.duration_ms)
    }

    pub fn ends_at(&self) -> Option<i64> {
        (self.status == Status::Running).then_some(self.ends_at)
    }

    /// The focus round being worked on or just finished, starting at 1.
    pub fn round(&self, rounds: u32) -> u32 {
        let n = match self.phase {
            Phase::Focus => self.done_in_cycle + 1,
            _ => self.done_in_cycle,
        };
        n.clamp(1, rounds.max(1))
    }

    pub fn start(&mut self, now: i64) {
        match self.status {
            Status::Running => return,
            Status::Idle => self.started_at = now,
            Status::Paused => {}
        }
        self.ends_at = now + self.left_ms;
        self.status = Status::Running;
    }

    pub fn pause(&mut self, now: i64) {
        if self.status == Status::Running {
            self.left_ms = self.remaining(now);
            self.status = Status::Paused;
        }
    }

    pub fn toggle(&mut self, now: i64) {
        match self.status {
            Status::Running => self.pause(now),
            _ => self.start(now),
        }
    }

    /// Back to the start of the current session, without counting it.
    pub fn reset(&mut self, plan: &Plan) {
        self.enter(self.phase, plan);
    }

    /// Moves on to the next session. A skipped focus still uses up its round, so
    /// skipping always gets to the long break. It is never counted as completed.
    pub fn skip(&mut self, now: i64, plan: &Plan) -> Option<Ended> {
        let ended = (self.status != Status::Idle).then(|| Ended {
            phase: self.phase,
            started_at: self.started_at,
            ended_at: now,
            active_ms: self.duration_ms - self.remaining(now),
            completed: false,
        });
        let was_running = self.status == Status::Running;
        self.advance(plan);
        if was_running && self.auto(plan) {
            self.start(now);
        }
        ended
    }

    /// Call often. Returns the finished session once its end time has passed.
    pub fn tick(&mut self, now: i64, plan: &Plan) -> Option<Ended> {
        if self.status != Status::Running || now < self.ends_at {
            return None;
        }
        let ended = Ended {
            phase: self.phase,
            started_at: self.started_at,
            // After sleep this is when the session really ended, not wake time.
            ended_at: self.ends_at,
            active_ms: self.duration_ms,
            completed: true,
        };
        self.advance(plan);
        if self.auto(plan) {
            self.start(now);
        }
        Some(ended)
    }

    /// New lengths apply at once when idle, otherwise from the next session.
    pub fn apply_plan(&mut self, plan: &Plan) {
        if self.status == Status::Idle {
            self.enter(self.phase, plan);
        }
    }

    /// After a restart, a session that was running comes back paused.
    pub fn restore(&mut self, now: i64, plan: &Plan) {
        self.pause(now);
        if self.status == Status::Idle || self.left_ms == 0 {
            self.enter(self.phase, plan);
        }
    }

    fn auto(&self, plan: &Plan) -> bool {
        match self.phase {
            Phase::Focus => plan.auto_focus,
            _ => plan.auto_breaks,
        }
    }

    fn advance(&mut self, plan: &Plan) {
        let next = match self.phase {
            Phase::Focus => {
                self.done_in_cycle += 1;
                if self.done_in_cycle >= plan.rounds.max(1) {
                    Phase::LongBreak
                } else {
                    Phase::ShortBreak
                }
            }
            Phase::ShortBreak => {
                // The rounds setting may have been lowered mid-cycle.
                if self.done_in_cycle >= plan.rounds.max(1) {
                    self.done_in_cycle = 0;
                }
                Phase::Focus
            }
            Phase::LongBreak => {
                self.done_in_cycle = 0;
                Phase::Focus
            }
        };
        self.enter(next, plan);
    }

    fn enter(&mut self, phase: Phase, plan: &Plan) {
        self.phase = phase;
        self.status = Status::Idle;
        self.duration_ms = plan.duration(phase);
        self.left_ms = self.duration_ms;
        self.ends_at = 0;
        self.started_at = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;
    const T0: i64 = 1_700_000_000_000;

    fn plan() -> Plan {
        Plan {
            focus_ms: 25 * MIN,
            short_ms: 5 * MIN,
            long_ms: 15 * MIN,
            rounds: 4,
            auto_breaks: false,
            auto_focus: false,
        }
    }

    fn finish(t: &mut Timer, now: &mut i64, p: &Plan) -> Ended {
        t.start(*now);
        *now += t.duration_ms;
        t.tick(*now, p).expect("session should end")
    }

    #[test]
    fn starts_idle_with_full_focus() {
        let t = Timer::new(&plan());
        assert_eq!((t.phase, t.status), (Phase::Focus, Status::Idle));
        assert_eq!(t.remaining(T0), 25 * MIN);
        assert_eq!(t.ends_at(), None);
    }

    #[test]
    fn remaining_comes_from_timestamps() {
        let mut t = Timer::new(&plan());
        t.start(T0);
        // No ticks at all in between.
        assert_eq!(t.remaining(T0 + 10 * MIN), 15 * MIN);
        assert_eq!(t.remaining(T0 + 24 * MIN + 59_500), 500);
    }

    #[test]
    fn pause_freezes_and_resume_continues() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        t.pause(T0 + 5 * MIN);
        assert_eq!(t.remaining(T0 + 500 * MIN), 20 * MIN);
        assert_eq!(t.tick(T0 + 500 * MIN, &p), None);
        t.start(T0 + 500 * MIN);
        assert_eq!(t.remaining(T0 + 501 * MIN), 19 * MIN);
    }

    #[test]
    fn starting_twice_does_not_add_time() {
        let mut t = Timer::new(&plan());
        t.start(T0);
        t.start(T0 + 5 * MIN);
        assert_eq!(t.remaining(T0 + 5 * MIN), 20 * MIN);
    }

    #[test]
    fn does_not_end_early() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        assert_eq!(t.tick(T0 + 25 * MIN - 1, &p), None);
        assert!(t.tick(T0 + 25 * MIN, &p).is_some());
        assert_eq!(t.tick(T0 + 25 * MIN, &p), None);
    }

    #[test]
    fn waking_from_sleep_ends_once_at_the_real_end_time() {
        let p = Plan { auto_breaks: true, ..plan() };
        let mut t = Timer::new(&p);
        t.start(T0);
        let wake = T0 + 8 * 60 * MIN;
        let ended = t.tick(wake, &p).unwrap();
        assert_eq!(ended.ended_at, T0 + 25 * MIN);
        assert_eq!(ended.active_ms, 25 * MIN);
        // The break starts when the computer wakes, so none of it is lost.
        assert_eq!(t.phase, Phase::ShortBreak);
        assert_eq!(t.remaining(wake), 5 * MIN);
    }

    #[test]
    fn long_break_after_four_rounds_then_cycle_restarts() {
        let p = plan();
        let (mut t, mut now) = (Timer::new(&p), T0);
        for round in 1..=4 {
            assert_eq!((t.phase, t.round(4)), (Phase::Focus, round));
            finish(&mut t, &mut now, &p);
            let want = if round == 4 { Phase::LongBreak } else { Phase::ShortBreak };
            assert_eq!((t.phase, t.round(4)), (want, round));
            finish(&mut t, &mut now, &p);
        }
        assert_eq!((t.phase, t.round(4)), (Phase::Focus, 1));
    }

    #[test]
    fn skipped_focus_uses_its_round_but_is_not_completed() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        let e = t.skip(T0 + 10 * MIN, &p).unwrap();
        assert!(!e.completed);
        assert_eq!(e.active_ms, 10 * MIN);
        assert_eq!((t.phase, t.done_in_cycle), (Phase::ShortBreak, 1));
    }

    #[test]
    fn skipping_over_and_over_goes_through_the_whole_cycle() {
        let p = plan();
        let mut t = Timer::new(&p);
        for _ in 0..2 {
            for round in 1..=4 {
                assert_eq!((t.phase, t.round(4)), (Phase::Focus, round));
                t.skip(T0, &p);
                assert_eq!(t.phase, if round == 4 { Phase::LongBreak } else { Phase::ShortBreak });
                t.skip(T0, &p);
            }
        }
    }

    #[test]
    fn active_time_excludes_pauses() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        t.pause(T0 + 3 * MIN);
        t.start(T0 + 60 * MIN);
        let e = t.skip(T0 + 62 * MIN, &p).unwrap();
        assert_eq!(e.active_ms, 5 * MIN);
        assert_eq!(e.started_at, T0);
    }

    #[test]
    fn skipping_an_idle_session_records_nothing() {
        let p = plan();
        let mut t = Timer::new(&p);
        assert_eq!(t.skip(T0, &p), None);
        assert_eq!(t.phase, Phase::ShortBreak);
    }

    #[test]
    fn auto_start_follows_each_setting() {
        let p = Plan { auto_breaks: true, ..plan() };
        let (mut t, mut now) = (Timer::new(&p), T0);
        finish(&mut t, &mut now, &p);
        assert_eq!((t.phase, t.status), (Phase::ShortBreak, Status::Running));
        now += 5 * MIN;
        t.tick(now, &p).unwrap();
        assert_eq!((t.phase, t.status), (Phase::Focus, Status::Idle));
    }

    #[test]
    fn skipping_while_paused_does_not_auto_start() {
        let p = Plan { auto_breaks: true, ..plan() };
        let mut t = Timer::new(&p);
        t.start(T0);
        t.pause(T0 + MIN);
        t.skip(T0 + MIN, &p);
        assert_eq!(t.status, Status::Idle);
    }

    #[test]
    fn reset_restores_the_same_session() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        t.reset(&p);
        assert_eq!((t.phase, t.status), (Phase::Focus, Status::Idle));
        assert_eq!(t.remaining(T0 + MIN), 25 * MIN);
    }

    #[test]
    fn new_lengths_wait_for_a_running_session() {
        let mut t = Timer::new(&plan());
        let longer = Plan { focus_ms: 50 * MIN, ..plan() };
        t.apply_plan(&longer);
        assert_eq!(t.remaining(T0), 50 * MIN);
        t.start(T0);
        t.apply_plan(&plan());
        assert_eq!(t.remaining(T0), 50 * MIN);
    }

    #[test]
    fn clock_moved_backwards_never_exceeds_the_session() {
        let mut t = Timer::new(&plan());
        t.start(T0);
        assert_eq!(t.remaining(T0 - 60 * MIN), 25 * MIN);
    }

    #[test]
    fn restart_brings_a_running_session_back_paused() {
        let p = plan();
        let mut t = Timer::new(&p);
        t.start(T0);
        let mut back = t.clone();
        back.restore(T0 + 10 * MIN, &p);
        assert_eq!((back.status, back.remaining(T0)), (Status::Paused, 15 * MIN));
        t.restore(T0 + 90 * MIN, &p);
        assert_eq!((t.status, t.remaining(T0)), (Status::Idle, 25 * MIN));
    }

    #[test]
    fn lowering_rounds_mid_cycle_recovers() {
        let p = plan();
        let (mut t, mut now) = (Timer::new(&p), T0);
        for _ in 0..3 {
            finish(&mut t, &mut now, &p);
            finish(&mut t, &mut now, &p);
        }
        let fewer = Plan { rounds: 2, ..p };
        assert_eq!(t.round(2), 2);
        finish(&mut t, &mut now, &fewer);
        assert_eq!(t.phase, Phase::LongBreak);
        finish(&mut t, &mut now, &fewer);
        assert_eq!(t.done_in_cycle, 0);
    }
}
