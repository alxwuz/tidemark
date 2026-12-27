//! Reads Wallpaper Engine projects: folders with a project.json inside.
//!
//! Video and web wallpapers run as they are. Scenes are converted, see
//! scene.rs. Application wallpapers are Windows programs, so they are listed
//! but cannot be added.

use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::VIDEO;

/// Steam's number for Wallpaper Engine, used as its workshop folder name.
const STEAM_ID: &str = "431960";
const MOST: usize = 2000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Video,
    Web,
    Scene,
}

#[derive(Clone, Debug)]
pub struct Project {
    pub folder: PathBuf,
    pub title: String,
    /// The kind and the file to open, or why it cannot be used.
    pub entry: Result<(Kind, PathBuf), &'static str>,
}

/// Finds projects in a folder: the folder itself, or up to three levels down,
/// so picking one wallpaper, the workshop folder or "projects" all work.
pub fn find(folder: &Path) -> Vec<Project> {
    let mut found = vec![];
    walk(folder, 3, &mut found);
    found.sort_by_key(|p| (p.entry.is_err(), p.title.to_lowercase()));
    found
}

fn walk(folder: &Path, depth: u32, found: &mut Vec<Project>) {
    if found.len() >= MOST {
        return;
    }
    if let Some(project) = read(folder) {
        found.push(project);
        return;
    }
    if depth == 0 {
        return;
    }
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        // file_type does not follow links, so loops are impossible.
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            walk(&entry.path(), depth - 1, found);
        }
    }
}

/// The scene's .json, or the .pkg it was packed into.
fn scene_file(folder: &Path, json: &Value) -> Option<PathBuf> {
    let name = json["file"].as_str().unwrap_or("scene.json");
    inside(folder, name).or_else(|| inside(folder, &Path::new(name).with_extension("pkg").to_string_lossy()))
}

/// Unpacks a zip into an empty folder. Entries that point outside are skipped.
pub fn unzip(zip: &Path, to: &Path) -> Result<(), String> {
    let bad = |e: &dyn std::fmt::Display| format!("That zip file can't be opened: {e}");
    let file = std::fs::File::open(zip).map_err(|e| bad(&e))?;
    let mut archive = zip::ZipArchive::new(std::io::BufReader::new(file)).map_err(|e| bad(&e))?;
    // Sizes inside a zip can lie, so what is really written gets counted.
    let mut left: u64 = 8 << 30;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| bad(&e))?;
        let Some(name) = entry.enclosed_name().filter(|_| entry.is_file()) else { continue };
        let target = to.join(name);
        std::fs::create_dir_all(target.parent().unwrap_or(to)).map_err(|e| bad(&e))?;
        let mut out = std::fs::File::create(target).map_err(|e| bad(&e))?;
        let written = std::io::copy(&mut std::io::Read::take(&mut entry, left), &mut out).map_err(|e| bad(&e))?;
        left -= written;
        if left == 0 {
            return Err("That zip file is too large.".into());
        }
    }
    Ok(())
}

pub fn manifest(folder: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(folder.join("project.json")).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

fn read(folder: &Path) -> Option<Project> {
    let json = manifest(folder)?;
    let title = json["title"].as_str().map(str::trim).filter(|t| !t.is_empty());
    let title = title.or_else(|| folder.file_name()?.to_str()).unwrap_or("Wallpaper").to_owned();
    let kind = json["type"].as_str().unwrap_or("").to_lowercase();
    let file = json["file"].as_str().and_then(|f| inside(folder, f));
    let ext = file.as_deref().and_then(Path::extension).and_then(|e| e.to_str()).unwrap_or("").to_lowercase();

    let entry = match (kind.as_str(), file) {
        ("scene", _) => scene_file(folder, &json).map(|f| (Kind::Scene, f)).ok_or("Its scene file is missing"),
        ("application", _) => Err("Application wallpapers are Windows programs"),
        ("video", Some(f)) if VIDEO.contains(&ext.as_str()) => Ok((Kind::Video, f)),
        ("video", Some(_)) => Err("This video format can't be played here. Convert it to MP4"),
        ("web", Some(f)) if ["html", "htm"].contains(&ext.as_str()) => Ok((Kind::Web, f)),
        ("video" | "web", _) => Err("Its main file is missing"),
        _ => Err("This type of wallpaper isn't supported"),
    };
    Some(Project { folder: folder.to_owned(), title, entry })
}

/// Joins a path written by someone else, refusing anything outside the folder.
pub fn inside(folder: &Path, relative: &str) -> Option<PathBuf> {
    let relative = relative.replace('\\', "/");
    let path = Path::new(&relative);
    if !path.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return None;
    }
    let full = folder.join(path).canonicalize().ok()?;
    (full.is_file() && full.starts_with(folder.canonicalize().ok()?)).then_some(full)
}

/// Where Steam keeps downloaded wallpapers on this computer, if it is there.
pub fn steam_folder() -> Option<PathBuf> {
    let mut roots: Vec<PathBuf> = vec![];
    if cfg!(windows) {
        for var in ["ProgramFiles(x86)", "ProgramFiles"] {
            roots.extend(std::env::var_os(var).map(|p| PathBuf::from(p).join("Steam")));
        }
        for drive in ["C", "D", "E", "F"] {
            roots.push(format!("{drive}:\\SteamLibrary").into());
            roots.push(format!("{drive}:\\Steam").into());
        }
    } else if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        roots.push(home.join("Library/Application Support/Steam"));
        roots.push(home.join(".local/share/Steam"));
    }
    roots.into_iter().map(|r| r.join("steamapps/workshop/content").join(STEAM_ID)).find(|p| p.is_dir())
}

/// Copies a folder. Links are left out, since they could point anywhere.
pub fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_folder(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

const BRIDGE: &str = include_str!("wallpaper_bridge.js");

/// Adds the parts of Wallpaper Engine's browser API that web wallpapers expect.
pub fn with_bridge(html: &str, folder: &Path) -> String {
    let fresh = crate::scene::with_player(html);
    let html = fresh.as_deref().unwrap_or(html);
    let properties = manifest(folder).map(|m| m["general"]["properties"].clone()).unwrap_or(Value::Null);
    // "<" is escaped so a property cannot close the script tag.
    let properties = properties.to_string().replace('<', "\\u003c");
    let script = format!("<script>{}</script>", BRIDGE.replace("__PROPERTIES__", &properties));
    // First thing in the page, but after the doctype to stay in standards mode.
    let lower = html.to_ascii_lowercase();
    let at = ["<head", "<html", "<!doctype"]
        .iter()
        .find_map(|tag| lower.find(tag).and_then(|i| lower[i..].find('>').map(|j| i + j + 1)))
        .unwrap_or(0);
    format!("{}{script}{}", &html[..at], &html[at..])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(root: &Path, name: &str, json: &str, files: &[&str]) {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.json"), json).unwrap();
        for f in files {
            std::fs::write(dir.join(f), "x").unwrap();
        }
    }

    #[test]
    fn finds_and_sorts_projects_by_what_can_run() {
        let root = std::env::temp_dir().join(format!("tidemark-we-{}", std::process::id()));
        project(&root, "1", r#"{"type":"scene","file":"scene.json","title":"A scene"}"#, &["scene.pkg"]);
        project(&root, "2", "\u{feff}{\"type\":\"Video\",\"file\":\"v.mp4\",\"title\":\"Waves\"}", &["v.mp4"]);
        project(&root, "3", r#"{"type":"web","file":"index.html"}"#, &["index.html"]);
        project(&root, "4", r#"{"type":"video","file":"../2/v.mp4","title":"Escapes"}"#, &[]);
        project(&root, "5", r#"{"type":"video","file":"v.wmv","title":"Old"}"#, &["v.wmv"]);
        project(&root, "6", "not json", &[]);

        let found = find(&root);
        let titles: Vec<_> = found.iter().map(|p| (p.title.as_str(), p.entry.is_ok())).collect();
        assert_eq!(
            titles,
            [("3", true), ("A scene", true), ("Waves", true), ("Escapes", false), ("Old", false)]
        );
        assert_eq!(find(&root.join("2")).len(), 1);
        assert_eq!(found[2].entry.as_ref().unwrap().0, Kind::Video);
        assert!(inside(&root, "/etc/passwd").is_none());

        let html = with_bridge("<!DOCTYPE html><html><head><title>t</title>", &root.join("3"));
        assert!(html.starts_with("<!DOCTYPE html><html><head><script>"));
        assert!(html.ends_with("</script><title>t</title>"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
