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
use std::path::PathBuf;
use std::sync::Arc;

use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

const PLAYER: &str = include_str!("player.html");

type FindMedia = Arc<dyn Fn(i64) -> Option<PathBuf> + Send + Sync>;

/// Starts the server and returns its base URL, secret included.
pub fn start(find_media: FindMedia) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    let v4 = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = v4.local_addr()?.port();
    let mut secret = [0u8; 16];
    getrandom::fill(&mut secret).map_err(|e| e.to_string())?;
    let secret: String = secret.iter().map(|b| format!("{b:02x}")).collect();

    // "localhost" can resolve to either address family.
    let v6 = TcpListener::bind((Ipv6Addr::LOCALHOST, port)).ok();
    for listener in [Some(v4), v6].into_iter().flatten() {
        let server = Server::from_listener(listener, None)?;
        let (secret, find) = (secret.clone(), find_media.clone());
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let (secret, find) = (secret.clone(), find.clone());
                // A video response stays open for as long as it plays.
                std::thread::spawn(move || {
                    let _ = handle(request, &secret, port, &find);
                });
            }
        });
    }
    Ok(format!("http://localhost:{port}/{secret}"))
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("static header")
}

fn handle(req: Request, secret: &str, port: u16, find: &FindMedia) -> std::io::Result<()> {
    let head = |name: &'static str| {
        req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str().to_owned())
    };
    // Checking the host stops DNS rebinding.
    let host_ok = head("Host").is_some_and(|h| h == format!("localhost:{port}"));
    let method_ok = matches!(req.method(), Method::Get | Method::Head);
    let path = req.url().split('?').next().unwrap_or("").to_owned();
    let inner = path.strip_prefix('/').and_then(|p| p.strip_prefix(secret));

    match inner {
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
                Some(path) => {
                    let range = head("Range");
                    send_file(req, path, range)
                }
                None => req.respond(Response::empty(404)),
            }
        }
        _ => req.respond(Response::empty(404)),
    }
}

fn send_file(req: Request, path: PathBuf, range: Option<String>) -> std::io::Result<()> {
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return req.respond(Response::empty(404)),
    };
    let total = file.metadata()?.len();
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    let mut headers = vec![
        header("Content-Type", mime(ext)),
        header("Accept-Ranges", "bytes"),
        header("X-Content-Type-Options", "nosniff"),
    ];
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

fn mime(ext: &str) -> &'static str {
    match ext {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "gif" => "image/gif",
        "png" => "image/png",
        "webp" => "image/webp",
        "avif" => "image/avif",
        _ => "image/jpeg",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
