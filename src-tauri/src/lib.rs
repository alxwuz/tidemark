mod db;
mod puppet;
mod scene;
mod server;
mod settings;
mod sound;
mod timer;
mod tray;
mod wallpaper_engine;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

use db::{Db, ImportedBackground, SavedMusic, Stats, Task};
use settings::Settings;
use timer::{Ended, Phase, Status, Timer};

struct Core {
    timer: Timer,
    settings: Settings,
    db: Db,
    active_task: Option<i64>,
    /// Shortcuts another program already holds, or that are not valid.
    shortcut_errors: Vec<String>,
}

struct App {
    core: Mutex<Core>,
    sound: sound::Player,
    tray: tray::Tray,
    media_dir: PathBuf,
    server: server::Urls,
    /// The last Wallpaper Engine folder looked through. The page picks by number.
    found: Mutex<Vec<wallpaper_engine::Project>>,
}

impl App {
    fn core(&self) -> MutexGuard<'_, Core> {
        self.core.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum Mode {
    Normal,
    Focus,
}

#[derive(Clone, Debug, Serialize)]
pub struct Snapshot {
    phase: Phase,
    status: Status,
    remaining_ms: i64,
    duration_ms: i64,
    ends_at: Option<i64>,
    round: u32,
    rounds: u32,
    /// Rounds finished or skipped since the last long break.
    done: u32,
    active_task: Option<i64>,
}

impl Snapshot {
    /// Rounded up, so a session shows its full length first and 0:00 only at the end.
    fn shown_secs(&self) -> i64 {
        (self.remaining_ms + 999) / 1000
    }

    fn label(&self) -> &'static str {
        phase_name(self.phase)
    }
}

fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Focus => "Focus",
        Phase::ShortBreak => "Short break",
        Phase::LongBreak => "Long break",
    }
}

impl Core {
    fn snapshot(&self) -> Snapshot {
        let now = now_ms();
        Snapshot {
            phase: self.timer.phase,
            status: self.timer.status,
            remaining_ms: self.timer.remaining(now),
            duration_ms: self.timer.duration_ms,
            ends_at: self.timer.ends_at(),
            round: self.timer.round(self.settings.rounds),
            rounds: self.settings.rounds,
            done: self.timer.done_in_cycle,
            active_task: self.active_task,
        }
    }

    fn save_timer(&self) {
        log(self.db.set("timer", &self.timer));
        log(self.db.set("active_task", &self.active_task));
    }
}

/// Wall-clock time. It keeps moving during sleep, unlike monotonic clocks on macOS.
fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn log<T, E: std::fmt::Display>(r: Result<T, E>) -> Option<T> {
    r.map_err(|e| eprintln!("tidemark: {e}")).ok()
}

type Res<T> = Result<T, String>;

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub enum Action {
    Toggle,
    Skip,
    Reset,
}

/// The one way the timer changes, whether from the window, tray or a shortcut.
pub fn act(app: &AppHandle, action: Action) {
    let state = app.state::<App>();
    let (snapshot, ended) = {
        let mut core = state.core();
        let (now, plan) = (now_ms(), core.settings.plan());
        // If the session ran out just before the click, it still counts.
        let mut ended = core.timer.tick(now, &plan);
        if ended.is_none() {
            match action {
                Action::Toggle => core.timer.toggle(now),
                Action::Reset => core.timer.reset(&plan),
                Action::Skip => ended = core.timer.skip(now, &plan),
            }
        }
        store(&core, ended.as_ref());
        (core.snapshot(), ended)
    };
    publish(app, &snapshot);
    if let Some(e) = ended {
        announce(app, &e, &snapshot);
    }
}

fn store(core: &Core, ended: Option<&Ended>) {
    // A few seconds of an instantly skipped session is not worth keeping.
    if let Some(e) = ended.filter(|e| e.completed || e.active_ms >= 60_000) {
        log(core.db.record(e, core.active_task));
    }
    core.save_timer();
}

fn publish(app: &AppHandle, s: &Snapshot) {
    let _ = app.emit("timer", s);
    app.state::<App>().tray.update(s);
    activity::set_running(s.status == Status::Running);
}

fn announce(app: &AppHandle, ended: &Ended, next: &Snapshot) {
    let _ = app.emit("session-ended", ended.completed);
    if !ended.completed {
        return;
    }
    let state = app.state::<App>();
    let (notify, sound, volume) = {
        let s = &state.core().settings;
        (s.notify, s.sound.clone(), s.sound_volume)
    };
    state.sound.play(&sound, volume);
    if notify {
        let mins = next.duration_ms / 60_000;
        let started = next.status == Status::Running;
        let (title, body) = match (ended.phase, next.phase) {
            (Phase::Focus, Phase::LongBreak) => ("Focus done", format!("Take a long break, {mins} min.")),
            (Phase::Focus, _) => ("Focus done", format!("Take a break, {mins} min.")),
            _ => ("Break over", format!("Next focus is {mins} min.")),
        };
        let body = if started { format!("{body} It has started.") } else { body };
        log(app.notification().builder().title(title).body(body).show());
    }
}

/// Checks the clock often, but only tells the window when the shown second changes.
fn run_clock(app: AppHandle) {
    let mut shown = (Status::Idle, -1);
    let mut visible = true;
    let mut fullscreen = false;
    loop {
        std::thread::sleep(Duration::from_millis(100));
        let state = app.state::<App>();
        let (snapshot, ended) = {
            let mut core = state.core();
            if core.timer.status != Status::Running {
                (core.snapshot(), None)
            } else {
                let plan = core.settings.plan();
                let ended = core.timer.tick(now_ms(), &plan);
                if ended.is_some() {
                    store(&core, ended.as_ref());
                }
                (core.snapshot(), ended)
            }
        };
        let key = (snapshot.status, snapshot.shown_secs());
        if ended.is_some() || (key != shown && snapshot.status == Status::Running) {
            publish(&app, &snapshot);
        }
        shown = key;
        if let Some(e) = ended {
            announce(&app, &e, &snapshot);
        }
        if let Some(w) = app.get_webview_window("main") {
            let now = w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false) && !cover::covered(&w);
            if now != visible {
                visible = now;
                let _ = app.emit("visible", now);
            }
            // The window's own green button also changes this.
            let now = w.is_fullscreen().unwrap_or(false);
            if now != fullscreen {
                fullscreen = now;
                let _ = app.emit("mode", if now { Mode::Focus } else { Mode::Normal });
            }
        }
    }
}

/// Stops macOS App Nap from delaying the end of a session while hidden.
mod activity {
    #[cfg(target_os = "macos")]
    pub fn set_running(on: bool) {
        use objc2::{rc::Retained, runtime::NSObjectProtocol, runtime::ProtocolObject};
        use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
        use std::sync::Mutex;

        struct Token(Retained<ProtocolObject<dyn NSObjectProtocol>>);
        // SAFETY: the token is opaque and only handed back to NSProcessInfo,
        // whose activity methods may be called from any thread.
        unsafe impl Send for Token {}
        static HELD: Mutex<Option<Token>> = Mutex::new(None);

        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        let process = NSProcessInfo::processInfo();
        if on && held.is_none() {
            *held = Some(Token(process.beginActivityWithOptions_reason(
                NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
                &NSString::from_str("Timer running"),
            )));
        } else if !on {
            if let Some(token) = held.take() {
                unsafe { process.endActivity(&token.0) };
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub fn set_running(_: bool) {}
}

/// On a Mac, a window behind others counts as hidden, and YouTube then stops its
/// music. So the page is told it stays visible, and the app itself watches for
/// covered windows, to stop the background.
mod cover {
    #[cfg(target_os = "macos")]
    use std::sync::atomic::{AtomicBool, Ordering};

    #[cfg(target_os = "macos")]
    static COVERED: AtomicBool = AtomicBool::new(false);

    #[cfg(target_os = "macos")]
    pub fn keep_page_visible(w: &tauri::WebviewWindow) -> tauri::Result<()> {
        use objc2::{msg_send, runtime::AnyObject, sel};
        w.with_webview(|v| {
            // SAFETY: Tauri runs this on the main thread, with its live WKWebView.
            unsafe {
                let view = &*(v.inner() as *const AnyObject);
                // Not a public function, so it may go away.
                let known: bool = msg_send![view, respondsToSelector: sel!(_setWindowOcclusionDetectionEnabled:)];
                if known {
                    let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
                }
            }
        })
    }

    /// Asks the main thread, and answers with what it said last time.
    #[cfg(target_os = "macos")]
    pub fn covered(w: &tauri::WebviewWindow) -> bool {
        use objc2::{msg_send, runtime::AnyObject};
        let _ = w.with_webview(|v| {
            const VISIBLE: usize = 1 << 1;
            // SAFETY: as above, and the window lives as long as its view.
            let state: usize = unsafe { msg_send![&*(v.ns_window() as *const AnyObject), occlusionState] };
            COVERED.store(state & VISIBLE == 0, Ordering::Relaxed);
        });
        COVERED.load(Ordering::Relaxed)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn covered(_: &tauri::WebviewWindow) -> bool {
        false
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

// ---- commands ----

#[derive(Serialize)]
struct Boot {
    timer: Snapshot,
    settings: Settings,
    shortcut_errors: Vec<String>,
    server: server::Urls,
    sounds: [&'static str; 5],
    mac: bool,
}

#[tauri::command]
fn boot(state: State<App>) -> Boot {
    let core = state.core();
    Boot {
        timer: core.snapshot(),
        settings: core.settings.clone(),
        shortcut_errors: core.shortcut_errors.clone(),
        server: state.server.clone(),
        sounds: sound::NAMES,
        mac: cfg!(target_os = "macos"),
    }
}

#[tauri::command]
fn timer_toggle(app: AppHandle) {
    act(&app, Action::Toggle);
}

#[tauri::command]
fn timer_skip(app: AppHandle) {
    act(&app, Action::Skip);
}

#[tauri::command]
fn timer_reset(app: AppHandle) {
    act(&app, Action::Reset);
}

#[derive(Serialize)]
struct Saved {
    settings: Settings,
    shortcut_errors: Vec<String>,
}

#[tauri::command]
fn save_settings(app: AppHandle, state: State<App>, settings: Settings) -> Res<Saved> {
    let new = settings.sanitized();
    let (snapshot, shortcuts_changed) = {
        let mut core = state.core();
        let keys = |s: &Settings| {
            (s.shortcuts_on, s.shortcut_toggle.clone(), s.shortcut_skip.clone())
        };
        let changed = keys(&core.settings) != keys(&new);
        core.db.set("settings", &new).map_err(text)?;
        core.settings = new.clone();
        core.timer.apply_plan(&new.plan());
        (core.snapshot(), changed)
    };
    if shortcuts_changed {
        // Not under the lock: registering waits for the main thread.
        let errors = register_shortcuts(&app, &new);
        state.core().shortcut_errors = errors;
    }
    publish(&app, &snapshot);
    let shortcut_errors = state.core().shortcut_errors.clone();
    Ok(Saved { settings: new, shortcut_errors })
}

#[tauri::command]
fn preview_sound(state: State<App>, name: String, volume: f32) {
    state.sound.play(&name, volume.clamp(0.0, 1.0));
}

#[tauri::command]
fn tasks(state: State<App>) -> Res<Vec<Task>> {
    state.core().db.tasks().map_err(text)
}

#[tauri::command]
fn add_task(app: AppHandle, state: State<App>, title: String) -> Res<Vec<Task>> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Type a task name first.".into());
    }
    let (list, snapshot) = {
        let mut core = state.core();
        let id = core.db.add_task(title).map_err(text)?;
        core.active_task.get_or_insert(id);
        core.save_timer();
        (core.db.tasks().map_err(text)?, core.snapshot())
    };
    publish(&app, &snapshot);
    Ok(list)
}

#[tauri::command]
fn set_task(app: AppHandle, state: State<App>, id: i64, title: String, done: bool) -> Res<Vec<Task>> {
    let (list, snapshot) = {
        let mut core = state.core();
        core.db.set_task(id, title.trim(), done).map_err(text)?;
        if done && core.active_task == Some(id) {
            core.active_task = None;
        }
        core.save_timer();
        (core.db.tasks().map_err(text)?, core.snapshot())
    };
    publish(&app, &snapshot);
    Ok(list)
}

#[tauri::command]
fn delete_task(app: AppHandle, state: State<App>, id: i64) -> Res<Vec<Task>> {
    let (list, snapshot) = {
        let mut core = state.core();
        core.db.delete_task(id).map_err(text)?;
        if core.active_task == Some(id) {
            core.active_task = None;
        }
        core.save_timer();
        (core.db.tasks().map_err(text)?, core.snapshot())
    };
    publish(&app, &snapshot);
    Ok(list)
}

#[tauri::command]
fn choose_task(app: AppHandle, state: State<App>, id: Option<i64>) {
    let snapshot = {
        let mut core = state.core();
        core.active_task = id;
        core.save_timer();
        core.snapshot()
    };
    publish(&app, &snapshot);
}

#[tauri::command]
fn stats(state: State<App>) -> Res<Stats> {
    state.core().db.stats(chrono::Local::now().date_naive()).map_err(text)
}

#[tauri::command]
fn backgrounds(state: State<App>) -> Res<Vec<ImportedBackground>> {
    list_backgrounds(&state)
}

fn list_backgrounds(state: &App) -> Res<Vec<ImportedBackground>> {
    let mut list = state.core().db.backgrounds().map_err(text)?;
    for b in list.iter_mut().filter(|b| b.kind == "web") {
        let folder = b.file.split_once('/').map(|(name, _)| state.media_dir.join(name));
        let kind = folder.and_then(|f| wallpaper_engine::manifest(&f)).unwrap_or_default();
        b.clicks = kind["type"].as_str().is_some_and(|t| t.eq_ignore_ascii_case("web"));
    }
    Ok(list)
}

const VIDEO: [&str; 4] = ["mp4", "m4v", "mov", "webm"];
const IMAGE: [&str; 6] = ["gif", "png", "jpg", "jpeg", "webp", "avif"];

/// Opens the file picker here rather than taking a path from the page.
#[tauri::command]
async fn import_backgrounds(app: AppHandle) -> Res<Option<i64>> {
    let all: Vec<&str> = VIDEO.iter().chain(&IMAGE).copied().collect();
    let picked = app.dialog().file().add_filter("Videos and images", &all).blocking_pick_files();
    let paths = picked.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect();
    import(&app, paths)
}

/// Copies the files into the app's folder, so the originals can be moved.
/// Returns the last one added.
fn import(app: &AppHandle, paths: Vec<PathBuf>) -> Res<Option<i64>> {
    let state = app.state::<App>();
    let mut last = None;
    let mut problem = None;
    for path in paths {
        match import_one(&state, &path) {
            Ok(id) => last = Some(id),
            Err(e) => problem = Some(e),
        }
    }
    let _ = app.emit("backgrounds-changed", ());
    match (last, problem) {
        (_, Some(e)) => Err(e),
        (last, None) => Ok(last),
    }
}

fn import_one(state: &App, path: &Path) -> Res<i64> {
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Background").to_owned();
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let kind = if VIDEO.contains(&ext.as_str()) {
        "video"
    } else if IMAGE.contains(&ext.as_str()) {
        "image"
    } else {
        return Err(format!("\"{name}\" is not a supported file. Use MP4, WebM, GIF or an image."));
    };
    add_file(state, path, &name, &ext, kind)
}

fn random_name() -> Res<String> {
    let mut id = [0u8; 8];
    getrandom::fill(&mut id).map_err(text)?;
    Ok(id.iter().map(|b| format!("{b:02x}")).collect())
}

fn add_file(state: &App, path: &Path, name: &str, ext: &str, kind: &str) -> Res<i64> {
    let file = format!("{}.{ext}", random_name()?);
    let dest = state.media_dir.join(&file);
    // Copy without holding the lock. Large videos take a while.
    if let Err(e) = std::fs::copy(path, &dest) {
        let _ = std::fs::remove_file(&dest);
        return Err(format!("Could not copy \"{name}\": {e}"));
    }
    state.core().db.add_background(name, &file, kind).map_err(text)
}

#[derive(Clone, Serialize)]
struct Found {
    title: String,
    kind: Option<wallpaper_engine::Kind>,
    problem: Option<&'static str>,
}

/// Lets the user pick a Wallpaper Engine folder and lists what is in it.
/// Returns nothing if they cancel.
#[tauri::command]
async fn find_wallpapers(app: AppHandle, zip: bool) -> Res<Option<Vec<Found>>> {
    if zip {
        let picked = app.dialog().file().add_filter("Zip files", &["zip"]).blocking_pick_file();
        return match picked.and_then(|f| f.into_path().ok()) {
            Some(file) => look_in_zip(&app, &file).map(Some),
            None => Ok(None),
        };
    }
    let mut dialog = app.dialog().file().set_title("Choose a Wallpaper Engine folder");
    if let Some(start) = wallpaper_engine::steam_folder() {
        dialog = dialog.set_directory(start);
    }
    match dialog.blocking_pick_folder().and_then(|f| f.into_path().ok()) {
        Some(folder) => Ok(Some(look_in(&app, &folder))),
        None => Ok(None),
    }
}

/// Unpacked zips live here until the next one, or the next launch.
fn unpack_dir(media_dir: &Path) -> PathBuf {
    media_dir.with_file_name("unpacked")
}

fn look_in_zip(app: &AppHandle, zip: &Path) -> Res<Vec<Found>> {
    let dir = unpack_dir(&app.state::<App>().media_dir);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(text)?;
    }
    wallpaper_engine::unzip(zip, &dir)?;
    Ok(look_in(app, &dir))
}

fn look_in(app: &AppHandle, folder: &Path) -> Vec<Found> {
    let projects = wallpaper_engine::find(folder);
    let list = projects
        .iter()
        .map(|p| Found {
            title: p.title.clone(),
            kind: p.entry.as_ref().ok().map(|(k, _)| *k),
            problem: p.entry.as_ref().err().copied(),
        })
        .collect();
    *app.state::<App>().found.lock().unwrap_or_else(|e| e.into_inner()) = projects;
    list
}

/// Adds one wallpaper from the last list.
#[tauri::command]
async fn add_wallpaper(app: AppHandle, index: usize) -> Res<i64> {
    let state = app.state::<App>();
    let project = state.found.lock().unwrap_or_else(|e| e.into_inner()).get(index).cloned();
    let project = project.ok_or("That wallpaper is no longer in the list.")?;
    let (kind, entry) = project.entry?;
    if kind == wallpaper_engine::Kind::Video {
        let ext = entry.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_lowercase();
        return add_file(&state, &entry, &project.title, &ext, "video");
    }
    // Web wallpapers need everything beside them, so the whole folder is copied.
    let name = random_name()?;
    let dest = state.media_dir.join(&name);
    if kind == wallpaper_engine::Kind::Scene {
        let assets = state.core().db.get::<PathBuf>("assets");
        if let Err(e) = convert_scene(&project.folder, &entry, &dest, assets) {
            let _ = std::fs::remove_dir_all(&dest);
            return Err(format!("\"{}\" could not be added. {e}", project.title));
        }
        let id = state.core().db.add_background(&project.title, &format!("{name}/index.html"), "web");
        return id.map_err(text);
    }
    let root = project.folder.canonicalize().map_err(text)?;
    let inner = entry.strip_prefix(&root).map_err(text)?.to_string_lossy().replace('\\', "/");
    if let Err(e) = wallpaper_engine::copy_folder(&root, &dest) {
        let _ = std::fs::remove_dir_all(&dest);
        return Err(format!("Could not copy \"{}\": {e}", project.title));
    }
    let id = state.core().db.add_background(&project.title, &format!("{name}/{inner}"), "web");
    id.map_err(text)
}

fn convert_scene(folder: &Path, entry: &Path, dest: &Path, assets: Option<PathBuf>) -> Res<()> {
    let file = entry.with_extension("json");
    let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("scene.json");
    scene::convert(folder, name, dest, assets)?;
    // Its settings and gallery picture are read from here later.
    std::fs::copy(folder.join("project.json"), dest.join("project.json")).map_err(text)?;
    let preview = wallpaper_engine::manifest(folder).and_then(|m| Some(m["preview"].as_str()?.to_owned()));
    if let Some((name, path)) = preview.and_then(|p| Some((p.clone(), wallpaper_engine::inside(folder, &p)?))) {
        if !name.contains(['/', '\\']) {
            log(std::fs::copy(path, dest.join(name)));
        }
    }
    Ok(())
}

/// The user's own copy of Wallpaper Engine's shared pictures, if they chose one
/// and it is still there.
#[tauri::command]
fn assets_folder(state: State<App>) -> Option<PathBuf> {
    state.core().db.get::<PathBuf>("assets").filter(|a| scene::is_assets(a))
}

/// Remembers where that folder is. Nothing is copied until a wallpaper needs it.
#[tauri::command]
async fn choose_assets(app: AppHandle) -> Res<Option<PathBuf>> {
    let picked = app.dialog().file().set_title("Choose Wallpaper Engine's assets folder").blocking_pick_folder();
    let Some(folder) = picked.and_then(|f| f.into_path().ok()) else { return Ok(None) };
    let found = [folder.clone(), folder.join("assets")].into_iter().find(|f| scene::is_assets(f));
    let found = found.ok_or("That isn't Wallpaper Engine's assets folder. It has a folder called materials in it.")?;
    app.state::<App>().core().db.set("assets", &found).map_err(text)?;
    Ok(Some(found))
}

/// The settings a wallpaper offers, as its maker wrote them.
#[tauri::command]
fn wallpaper_options(state: State<App>, id: i64) -> Res<serde_json::Value> {
    let file = state.core().db.background_file(id).map_err(text)?;
    let folder = file.as_deref().and_then(|f| f.split_once('/')).map(|(name, _)| state.media_dir.join(name));
    let manifest = folder.and_then(|f| wallpaper_engine::manifest(&f)).unwrap_or_default();
    Ok(manifest["general"]["properties"].clone())
}

#[tauri::command]
fn delete_background(state: State<App>, id: i64) -> Res<Vec<ImportedBackground>> {
    let core = state.core();
    if let Some(file) = core.db.background_file(id).map_err(text)? {
        core.db.delete_background(id).map_err(text)?;
        // A web wallpaper is a folder in here, "<random name>/<its page>".
        match file.split_once('/') {
            Some((folder, _)) => log(std::fs::remove_dir_all(state.media_dir.join(folder))),
            None => log(std::fs::remove_file(state.media_dir.join(file))),
        };
    }
    drop(core);
    list_backgrounds(&state)
}

#[tauri::command]
fn music(state: State<App>) -> Res<Vec<SavedMusic>> {
    state.core().db.music().map_err(text)
}

#[tauri::command]
fn save_music(
    state: State<App>,
    name: String,
    video_id: Option<String>,
    list_id: Option<String>,
) -> Res<Vec<SavedMusic>> {
    let core = state.core();
    core.db.save_music(&name, video_id.as_deref(), list_id.as_deref()).map_err(text)?;
    core.db.music().map_err(text)
}

#[tauri::command]
fn rename_music(state: State<App>, id: i64, name: String) -> Res<Vec<SavedMusic>> {
    let core = state.core();
    core.db.rename_music(id, name.trim()).map_err(text)?;
    core.db.music().map_err(text)
}

#[tauri::command]
fn delete_music(state: State<App>, id: i64) -> Res<Vec<SavedMusic>> {
    let core = state.core();
    core.db.delete_music(id).map_err(text)?;
    core.db.music().map_err(text)
}

/// Async, because these window calls wait for the main thread.
#[tauri::command]
async fn set_mode(app: AppHandle, mode: Mode) -> Res<Mode> {
    if let Some(w) = app.get_webview_window("main") {
        w.set_fullscreen(mode == Mode::Focus).map_err(text)?;
    }
    Ok(mode)
}

/// Returns the shortcuts that could not be registered.
fn register_shortcuts(app: &AppHandle, s: &Settings) -> Vec<String> {
    let keys = app.global_shortcut();
    log(keys.unregister_all());
    if !s.shortcuts_on {
        return vec![];
    }
    let mut errors = vec![];
    for (combo, action) in [(&s.shortcut_toggle, 0), (&s.shortcut_skip, 1)] {
        if combo.is_empty() {
            continue;
        }
        let result = combo.parse::<Shortcut>().map_err(text).and_then(|key| {
            keys.on_shortcut(key, move |app, _, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                match action {
                    0 => act(app, Action::Toggle),
                    _ => act(app, Action::Skip),
                }
            })
            .map_err(text)
        });
        if let Err(e) = result {
            eprintln!("shortcut {combo}: {e}");
            errors.push(combo.clone());
        }
    }
    errors
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(w) = app.get_webview_window("main") {
                log(cover::keep_page_visible(&w));
            }
            let handle = app.handle().clone();
            let dir = app.path().app_data_dir()?;
            let media_dir = dir.join("backgrounds");
            std::fs::create_dir_all(&media_dir)?;
            let _ = std::fs::remove_dir_all(unpack_dir(&media_dir));

            let db = Db::open(&dir.join("tidemark.db"))?;
            let settings = db.get::<Settings>("settings").unwrap_or_default().sanitized();
            let plan = settings.plan();
            let mut timer = db.get::<Timer>("timer").unwrap_or_else(|| Timer::new(&plan));
            timer.restore(now_ms(), &plan);
            let active_task = db.get::<Option<i64>>("active_task").flatten();
            let shortcut_errors = register_shortcuts(&handle, &settings);

            let (lookup, folder) = (handle.clone(), media_dir.clone());
            let server = server::start(Arc::new(move |id| {
                let state = lookup.try_state::<App>()?;
                let file = state.core().db.background_file(id).ok()??;
                let top = file.split_once('/').map_or(folder.clone(), |(name, _)| folder.join(name));
                Some(server::Media { path: folder.join(file), folder: top })
            }))
            .map_err(|e| e.to_string())?;

            let tray = tray::Tray::build(&handle)?;
            let core = Core { timer, settings, db, active_task, shortcut_errors };
            tray.update(&core.snapshot());
            app.manage(App {
                core: Mutex::new(core),
                sound: sound::Player::spawn(),
                tray,
                media_dir,
                server,
                found: Mutex::new(vec![]),
            });
            std::thread::spawn(move || run_clock(handle));
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let hide = window.state::<App>().core().settings.close_to_tray;
                if hide {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                let (app, paths) = (window.app_handle().clone(), paths.clone());
                std::thread::spawn(move || {
                    let zip = paths.iter().find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")));
                    if let Some(zip) = zip {
                        match look_in_zip(&app, zip) {
                            Ok(found) => app.emit("wallpapers-found", found).unwrap_or(()),
                            Err(e) => app.emit("dropped", Err::<Option<i64>, _>(e)).unwrap_or(()),
                        }
                        return;
                    }
                    if let Some(folder) = paths.iter().find(|p| p.is_dir()) {
                        let _ = app.emit("wallpapers-found", look_in(&app, folder));
                        return;
                    }
                    let result = import(&app, paths);
                    let _ = app.emit("dropped", result);
                });
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            timer_toggle,
            timer_skip,
            timer_reset,
            save_settings,
            preview_sound,
            tasks,
            add_task,
            set_task,
            delete_task,
            choose_task,
            stats,
            backgrounds,
            import_backgrounds,
            delete_background,
            wallpaper_options,
            assets_folder,
            choose_assets,
            find_wallpapers,
            add_wallpaper,
            music,
            save_music,
            rename_music,
            delete_music,
            set_mode,
        ])
        .build(tauri::generate_context!())
        .expect("Tidemark could not start");

    app.run(|app, event| match event {
        tauri::RunEvent::Exit => {
            let state = app.state::<App>();
            let mut core = state.core();
            core.timer.pause(now_ms());
            core.save_timer();
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show_main(app),
        _ => {}
    });
}
