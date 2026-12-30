use std::path::Path;

use chrono::{Local, NaiveDate, TimeZone};
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::{de::DeserializeOwned, Serialize};

use crate::timer::{Ended, Phase};

pub struct Db {
    conn: Connection,
}

#[derive(Clone, Debug, Serialize)]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub done: bool,
    pub pomodoros: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct ImportedBackground {
    pub id: i64,
    pub name: String,
    pub file: String,
    /// "video", "image" or "web"
    pub kind: String,
    /// A web page that can be clicked, rather than a picture or a scene.
    pub clicks: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedMusic {
    pub id: i64,
    pub name: String,
    pub video_id: Option<String>,
    pub list_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Day {
    pub date: String,
    pub pomodoros: i64,
    pub minutes: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Stats {
    /// Oldest first. The last entry is today.
    pub days: Vec<Day>,
    pub streak: u32,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phase TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    active_ms INTEGER NOT NULL,
    completed INTEGER NOT NULL,
    day TEXT NOT NULL,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS sessions_day ON sessions(day);
CREATE INDEX IF NOT EXISTS sessions_task ON sessions(task_id);
CREATE TABLE IF NOT EXISTS backgrounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    file TEXT NOT NULL,
    kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS music (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    video_id TEXT,
    list_id TEXT
);
";

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.execute_batch(SCHEMA)?;
        Ok(Db { conn })
    }

    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let text: Option<String> = self
            .conn
            .query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
            .optional()
            .ok()?;
        serde_json::from_str(&text?).ok()
    }

    pub fn set<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let text = serde_json::to_string(value).expect("plain data always serialises");
        self.conn.execute(
            "INSERT INTO kv (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, text],
        )?;
        Ok(())
    }

    pub fn record(&self, e: &Ended, task: Option<i64>) -> Result<()> {
        let phase = match e.phase {
            Phase::Focus => "focus",
            Phase::ShortBreak => "short_break",
            Phase::LongBreak => "long_break",
        };
        // Stored as the local day at the time, so later travel or DST changes
        // cannot move old sessions to another day.
        let day = Local.timestamp_millis_opt(e.ended_at).unwrap().date_naive();
        let task = task.filter(|_| e.phase == Phase::Focus);
        self.conn.execute(
            "INSERT INTO sessions (phase, started_at, ended_at, active_ms, completed, day, task_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT id FROM tasks WHERE id = ?7))",
            params![phase, e.started_at, e.ended_at, e.active_ms, e.completed, day.to_string(), task],
        )?;
        Ok(())
    }

    pub fn stats(&self, today: NaiveDate) -> Result<Stats> {
        let mut days = Vec::with_capacity(7);
        for back in (0..7).rev() {
            let date = (today - chrono::Days::new(back)).to_string();
            let (pomodoros, ms): (i64, i64) = self.conn.query_row(
                "SELECT COALESCE(SUM(completed), 0), COALESCE(SUM(active_ms), 0)
                 FROM sessions WHERE day = ?1 AND phase = 'focus'",
                [&date],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            days.push(Day { date, pomodoros, minutes: ms / 60_000 });
        }
        let mut q = self.conn.prepare(
            "SELECT DISTINCT day FROM sessions
             WHERE phase = 'focus' AND completed = 1 AND day <= ?1 ORDER BY day DESC",
        )?;
        let active = q
            .query_map([today.to_string()], |r| r.get::<_, String>(0))?
            .filter_map(|d| d.ok()?.parse().ok())
            .collect::<Vec<NaiveDate>>();
        Ok(Stats { days, streak: streak(&active, today) })
    }

    pub fn tasks(&self) -> Result<Vec<Task>> {
        let mut q = self.conn.prepare(
            "SELECT t.id, t.title, t.done,
                    (SELECT COUNT(*) FROM sessions s WHERE s.task_id = t.id AND s.completed = 1)
             FROM tasks t ORDER BY t.done, t.id",
        )?;
        let rows = q.query_map([], |r| {
            Ok(Task { id: r.get(0)?, title: r.get(1)?, done: r.get(2)?, pomodoros: r.get(3)? })
        })?;
        rows.collect()
    }

    pub fn add_task(&self, title: &str) -> Result<i64> {
        self.conn.execute("INSERT INTO tasks (title) VALUES (?1)", [title])?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn set_task(&self, id: i64, title: &str, done: bool) -> Result<()> {
        self.conn
            .execute("UPDATE tasks SET title = ?2, done = ?3 WHERE id = ?1", params![id, title, done])?;
        Ok(())
    }

    pub fn delete_task(&self, id: i64) -> Result<()> {
        self.conn.execute("DELETE FROM tasks WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn backgrounds(&self) -> Result<Vec<ImportedBackground>> {
        let mut q = self.conn.prepare("SELECT id, name, file, kind FROM backgrounds ORDER BY id")?;
        let rows = q.query_map([], |r| {
            Ok(ImportedBackground { id: r.get(0)?, name: r.get(1)?, file: r.get(2)?, kind: r.get(3)?, clicks: false })
        })?;
        rows.collect()
    }

    pub fn add_background(&self, name: &str, file: &str, kind: &str) -> Result<i64> {
        self.conn
            .execute("INSERT INTO backgrounds (name, file, kind) VALUES (?1, ?2, ?3)", [name, file, kind])?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn background_file(&self, id: i64) -> Result<Option<String>> {
        self.conn.query_row("SELECT file FROM backgrounds WHERE id = ?1", [id], |r| r.get(0)).optional()
    }

    pub fn delete_background(&self, id: i64) -> Result<()> {
        self.conn.execute("DELETE FROM backgrounds WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn music(&self) -> Result<Vec<SavedMusic>> {
        let mut q = self.conn.prepare("SELECT id, name, video_id, list_id FROM music ORDER BY id")?;
        let rows = q.query_map([], |r| {
            Ok(SavedMusic { id: r.get(0)?, name: r.get(1)?, video_id: r.get(2)?, list_id: r.get(3)? })
        })?;
        rows.collect()
    }

    pub fn save_music(&self, name: &str, video: Option<&str>, list: Option<&str>) -> Result<()> {
        let known: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM music WHERE video_id IS ?1 AND list_id IS ?2",
                params![video, list],
                |r| r.get(0),
            )
            .optional()?;
        if known.is_none() {
            self.conn.execute(
                "INSERT INTO music (name, video_id, list_id) VALUES (?1, ?2, ?3)",
                params![name, video, list],
            )?;
        }
        Ok(())
    }

    pub fn rename_music(&self, id: i64, name: &str) -> Result<()> {
        self.conn.execute("UPDATE music SET name = ?2 WHERE id = ?1", params![id, name])?;
        Ok(())
    }

    pub fn delete_music(&self, id: i64) -> Result<()> {
        self.conn.execute("DELETE FROM music WHERE id = ?1", [id])?;
        Ok(())
    }
}

/// Days in a row with a finished focus session. `active` is newest first.
/// Today not having one yet does not break the streak.
fn streak(active: &[NaiveDate], today: NaiveDate) -> u32 {
    let mut expected = match active.first() {
        Some(d) if *d == today => today,
        Some(d) if Some(*d) == today.pred_opt() => *d,
        _ => return 0,
    };
    let mut n = 0;
    for d in active {
        if *d != expected {
            break;
        }
        n += 1;
        expected = match expected.pred_opt() {
            Some(p) => p,
            None => break,
        };
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn db() -> Db {
        Db::init(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn focus(day: &str, minutes: i64, completed: bool) -> Ended {
        let noon = d(day).and_hms_opt(12, 0, 0).unwrap().and_local_timezone(Local).unwrap();
        Ended {
            phase: Phase::Focus,
            started_at: noon.timestamp_millis() - minutes * 60_000,
            ended_at: noon.timestamp_millis(),
            active_ms: minutes * 60_000,
            completed,
        }
    }

    #[test]
    fn streak_counts_back_from_today_or_yesterday() {
        let today = d("2026-03-02");
        assert_eq!(streak(&[], today), 0);
        assert_eq!(streak(&[d("2026-03-02"), d("2026-03-01"), d("2026-02-28")], today), 3);
        assert_eq!(streak(&[d("2026-03-01"), d("2026-02-28")], today), 2);
        assert_eq!(streak(&[d("2026-02-28")], today), 0);
        assert_eq!(streak(&[d("2026-03-02"), d("2026-02-28")], today), 1);
    }

    #[test]
    fn stats_cover_seven_days() {
        let db = db();
        db.record(&focus("2026-03-02", 25, true), None).unwrap();
        db.record(&focus("2026-03-02", 10, false), None).unwrap();
        db.record(&focus("2026-02-24", 25, true), None).unwrap();
        db.record(&focus("2026-02-23", 25, true), None).unwrap();
        let s = db.stats(d("2026-03-02")).unwrap();
        assert_eq!(s.days.len(), 7);
        assert_eq!(s.days[6], Day { date: "2026-03-02".into(), pomodoros: 1, minutes: 35 });
        assert_eq!(s.days[0], Day { date: "2026-02-24".into(), pomodoros: 1, minutes: 25 });
        assert_eq!(s.streak, 1);
    }

    #[test]
    fn pomodoros_count_per_task_and_survive_task_deletion() {
        let db = db();
        let id = db.add_task("Write").unwrap();
        db.record(&focus("2026-03-02", 25, true), Some(id)).unwrap();
        db.record(&focus("2026-03-02", 5, false), Some(id)).unwrap();
        assert_eq!(db.tasks().unwrap()[0].pomodoros, 1);
        db.delete_task(id).unwrap();
        // A task deleted mid-session must not lose the session.
        db.record(&focus("2026-03-02", 25, true), Some(id)).unwrap();
        assert_eq!(db.stats(d("2026-03-02")).unwrap().days[6].pomodoros, 2);
    }
}
