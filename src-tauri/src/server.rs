//! A tiny loopback web server.
//!
//! YouTube refuses to play inside pages without a normal web origin and
//! referrer (error 153), which is what packaged Tauri pages are. So the player
//! page is served from http://localhost instead. Imported backgrounds are
//! served here too, because it supports seeking on every platform.
//!
//! It listens only on this computer, and every path starts with a secret that
//! changes at each launch, so other pages and programs cannot read from it.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::wallpaper_engine;

const PLAYER: &str = include_str!("player.html");

pub struct Media {
    pub path: PathBuf,
    /// For a web wallpaper, the top folder it was imported as.
    pub folder: PathBuf,
}

type FindMedia = Arc<dyn Fn(i64) -> Option<Media> + Send + Sync>;

#[derive(Clone, serde::Serialize)]
pub struct Urls {
    /// The player page and imported files.
    pub app: String,
    /// Web wallpapers. They are other people's code and can see their own
    /// address, so they get a separate secret that opens nothing else.
    pub web: String,
}

fn secret() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Starts the server and returns its base URLs, secrets included.
pub fn start(find_media: FindMedia) -> Result<Urls, Box<dyn std::error::Error + Send + Sync>> {
    let v4 = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = v4.local_addr()?.port();
    let secrets = Arc::new([secret()?, secret()?]);

    // "localhost" can resolve to either address family.
    let v6 = TcpListener::bind((Ipv6Addr::LOCALHOST, port)).ok();
    for listener in [Some(v4), v6].into_iter().flatten() {
        let server = Server::from_listener(listener, None)?;
        let (secrets, find) = (secrets.clone(), find_media.clone());
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let (secrets, find) = (secrets.clone(), find.clone());
                // A video response stays open for as long as it plays.
                std::thread::spawn(move || {
                    let _ = handle(request, &secrets, port, &find);
                });
            }
        });
    }
    let url = |s: &str| format!("http://localhost:{port}/{s}");
    Ok(Urls { app: url(&secrets[0]), web: url(&secrets[1]) })
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("static header")
}

fn handle(req: Request, secrets: &[String; 2], port: u16, find: &FindMedia) -> std::io::Result<()> {
    let head = |name: &'static str| {
        req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str().to_owned())
    };
    // Checking the host stops DNS rebinding.
    let host_ok = head("Host").is_some_and(|h| h == format!("localhost:{port}"));
    let method_ok = matches!(req.method(), Method::Get | Method::Head);
    let path = req.url().split('?').next().unwrap_or("").to_owned();
    let under = |secret: &str| path.strip_prefix('/').and_then(|p| p.strip_prefix(secret));
    if let Some(rest) = under(&secrets[1]).filter(|_| host_ok && method_ok) {
        let range = head("Range");
        return send_web(req, port, rest, range, find);
    }

    match under(&secrets[0]) {
        Some("/player") if host_ok && method_ok => req.respond(
            Response::from_string(PLAYER)
                .with_header(header("Content-Type", "text/html; charset=utf-8"))
                .with_header(header("Referrer-Policy", "strict-origin-when-cross-origin"))
                .with_header(header(
                    "Content-Security-Policy",
                    "default-src 'none'; script-src 'unsafe-inline' https://www.youtube.com; \
                     style-src 'unsafe-inline'; frame-src https://www.youtube.com https://www.youtube-nocookie.com",
                )),
        ),
        Some(rest) if host_ok && method_ok && rest.starts_with("/media/") => {
            let file = rest["/media/".len()..].parse().ok().and_then(|id| find(id));
            match file {
                Some(Media { path, .. }) => {
                    let range = head("Range");
                    send_file(req, path, range, vec![header("Access-Control-Allow-Origin", "*")])
                }
                None => req.respond(Response::empty(404)),
            }
        }
        // The picture that came with a wallpaper, for the gallery.
        Some(rest) if host_ok && method_ok && rest.starts_with("/preview/") => {
            let picture = rest["/preview/".len()..].parse().ok().and_then(|id| {
                let folder = find(id)?.folder;
                let name = wallpaper_engine::manifest(&folder)?["preview"].as_str()?.to_owned();
                wallpaper_engine::inside(&folder, &name)
            });
            match picture {
                Some(path) => send_file(req, path, None, vec![header("Access-Control-Allow-Origin", "*")]),
                None => req.respond(Response::empty(404)),
            }
        }
        _ => req.respond(Response::empty(404)),
    }
}

/// Serves "/<id>/<path>" from a web wallpaper's own folder.
fn send_web(req: Request, port: u16, rest: &str, range: Option<String>, find: &FindMedia) -> std::io::Result<()> {
    let found = rest.strip_prefix('/').and_then(|r| r.split_once('/')).and_then(|(id, file)| {
        let Media { path: entry, folder } = find(id.parse().ok()?)?;
        // Without a manifest it is a plain file, which has its own address.
        wallpaper_engine::manifest(&folder)?;
        let path = wallpaper_engine::inside(&folder, &percent_decode(file)?)?;
        Some((folder, entry, path))
    });
    let Some((folder, entry, path)) = found else {
        return req.respond(Response::empty(404));
    };
    // The page runs sandboxed with no origin of its own, so its own files need this.
    let open = header("Access-Control-Allow-Origin", "*");
    if entry.canonicalize().is_ok_and(|e| e == path) {
        let html = String::from_utf8_lossy(&std::fs::read(&path)?).into_owned();
        return req.respond(
            Response::from_string(wallpaper_engine::with_bridge(&html, &folder))
                .with_header(header("Content-Type", "text/html; charset=utf-8"))
                .with_header(header(
                    "Content-Security-Policy",
                    // Not 'self', which matches nothing in a sandboxed page in WebKit.
                    &format!(
                        "sandbox allow-scripts; default-src http://localhost:{port} https: data: blob: \
                         'unsafe-inline' 'unsafe-eval'"
                    ),
                ))
                .with_header(open),
        );
    }
    send_file(req, path, range, vec![open])
}

fn percent_decode(text: &str) -> Option<String> {
    let mut out = Vec::with_capacity(text.len());
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        out.push(match b {
            b'%' => {
                let hex = [bytes.next()?, bytes.next()?];
                u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?
            }
            _ => b,
        });
    }
    String::from_utf8(out).ok()
}

fn send_file(req: Request, path: PathBuf, range: Option<String>, extra: Vec<Header>) -> std::io::Result<()> {
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return req.respond(Response::empty(404)),
    };
    let total = file.metadata()?.len();
    let mut headers = extra;
    headers.extend([
        header("Content-Type", mime(&path)),
        header("Accept-Ranges", "bytes"),
        header("X-Content-Type-Options", "nosniff"),
    ]);
    let (status, start, len) = match range.as_deref().map(|r| parse_range(r, total)) {
        None => (200, 0, total),
        Some(Some((a, b))) => {
            headers.push(header("Content-Range", &format!("bytes {a}-{b}/{total}")));
            (206, a, b - a + 1)
        }
        Some(None) => {
            return req.respond(
                Response::empty(416).with_header(header("Content-Range", &format!("bytes */{total}"))),
            )
        }
    };
    file.seek(SeekFrom::Start(start))?;
    // The threshold keeps Content-Length; without it large files are chunked,
    // and media players then refuse to seek.
    let response = Response::new(StatusCode(status), headers, file.take(len), Some(len as usize), None)
        .with_chunked_threshold(usize::MAX);
    req.respond(response)
}

/// Parses a single "bytes=a-b" range into inclusive offsets.
fn parse_range(value: &str, total: u64) -> Option<(u64, u64)> {
    let (a, b) = value.strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let last = total.checked_sub(1)?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        (total.saturating_sub(n), last)
    } else {
        let end = if b.is_empty() { last } else { b.parse::<u64>().ok()?.min(last) };
        (a.parse().ok()?, end)
    };
    (start <= end).then_some((start, end))
}

fn mime(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "gif" => "image/gif",
        "png" => "image/png",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "txt" | "frag" | "vert" | "glsl" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decoding() {
        assert_eq!(percent_decode("a%20b%C3%A9.js").as_deref(), Some("a b\u{e9}.js"));
        assert_eq!(percent_decode("bad%2"), None);
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=10-900", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=-5", 100), Some((95, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=9-2", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("junk", 100), None);
    }
}
