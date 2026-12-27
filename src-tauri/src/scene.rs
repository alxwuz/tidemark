//! Turns a Wallpaper Engine scene into a small web wallpaper.
//!
//! A scene is a list of picture layers with effects, packed in a .pkg file.
//! The pictures are converted here to PNG, JPEG or MP4, and scene_player.js
//! draws the layers. Particles, text and sound are left out.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

const PLAYER: &str = include_str!("scene_player.js");

/// Effects scene_player.js can draw. Others are skipped, which leaves the
/// layer visible without that effect.
const EFFECTS: [&str; 9] = [
    "waterripple", "waterwaves", "foliagesway", "blend", "scroll", "pulse", "opacity", "tint", "perspective",
];

type Res<T> = Result<T, String>;

enum Files {
    Package { data: Vec<u8>, index: HashMap<String, (usize, usize)> },
    /// A project that was never packed, as in Wallpaper Engine's "myprojects".
    Folder(PathBuf),
}

impl Files {
    fn open(folder: &Path, scene: &str) -> Res<Files> {
        let packed = Path::new(scene).with_extension("pkg");
        match crate::wallpaper_engine::inside(folder, &packed.to_string_lossy()) {
            Some(path) => {
                let data = std::fs::read(path).map_err(|e| e.to_string())?;
                let index = read_index(&data).ok_or("The scene file is damaged.")?;
                Ok(Files::Package { data, index })
            }
            None => Ok(Files::Folder(folder.to_owned())),
        }
    }

    fn get(&self, name: &str) -> Option<Vec<u8>> {
        match self {
            Files::Package { data, index } => {
                let (start, len) = *index.get(name)?;
                Some(data.get(start..start.checked_add(len)?)?.to_vec())
            }
            Files::Folder(folder) => std::fs::read(crate::wallpaper_engine::inside(folder, name)?).ok(),
        }
    }

    fn json(&self, name: &str) -> Option<Value> {
        serde_json::from_slice(&self.get(name)?).ok()
    }
}

/// Reads little-endian values and never runs past the end.
struct Reader<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let part = self.data.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(part)
    }
    fn int(&mut self) -> Option<i32> {
        Some(i32::from_le_bytes(self.bytes(4)?.try_into().ok()?))
    }
    fn size(&mut self) -> Option<usize> {
        self.int()?.try_into().ok()
    }
    fn text(&mut self) -> Option<&'a str> {
        let n = self.size()?;
        std::str::from_utf8(self.bytes(n)?).ok()
    }
    fn until_zero(&mut self) -> Option<&'a [u8]> {
        let len = self.data.get(self.at..)?.iter().position(|b| *b == 0)?;
        let part = self.bytes(len);
        self.at += 1;
        part
    }
}

fn read_index(data: &[u8]) -> Option<HashMap<String, (usize, usize)>> {
    let mut r = Reader { data, at: 0 };
    if !r.text()?.starts_with("PKGV") {
        return None;
    }
    let count = r.size()?;
    let mut list = vec![];
    for _ in 0..count {
        list.push((r.text()?.to_owned(), r.size()?, r.size()?));
    }
    Some(list.into_iter().map(|(name, start, len)| (name, (r.at + start, len))).collect())
}

/// Writes the converted wallpaper into `to`, with "index.html" as its page.
pub fn convert(folder: &Path, scene: &str, to: &Path) -> Res<()> {
    let files = Files::open(folder, scene)?;
    let source = files.json(scene).ok_or("The scene file can't be read.")?;
    let mut textures = Textures { files: &files, to, done: Map::new(), names: HashMap::new() };
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;

    let mut layers = vec![];
    for object in source["objects"].as_array().into_iter().flatten() {
        // Parents without a picture still move their children.
        let mut layer = Map::new();
        for key in ["id", "parent", "origin", "scale", "angles", "size", "alpha", "color", "brightness", "visible", "colorBlendMode"] {
            if let Some(v) = object.get(key) {
                layer.insert(key.into(), v.clone());
            }
        }
        let image = object["image"].as_str().unwrap_or("");
        if image.ends_with("util/fullscreenlayer.json") {
            layer.insert("fullscreen".into(), json!(true));
        } else if image.ends_with("util/solidlayer.json") {
            layer.insert("solid".into(), json!(true));
        } else if let Some(material) = files.json(image).and_then(|m| files.json(m["material"].as_str()?)) {
            let pass = &material["passes"][0];
            if let Some(name) = pass["textures"][0].as_str().and_then(|t| textures.add(t)) {
                layer.insert("texture".into(), json!(name));
            }
            layer.insert("additive".into(), json!(pass["blending"].as_str() == Some("additive")));
        }

        let mut effects = vec![];
        for effect in object["effects"].as_array().into_iter().flatten() {
            let file = effect["file"].as_str().unwrap_or("");
            let kind = file.rsplit('/').nth(1).unwrap_or("");
            if !EFFECTS.contains(&kind) {
                continue;
            }
            let pass = &effect["passes"][0];
            let used: Vec<Value> = pass["textures"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| t.as_str().and_then(|t| textures.add(t)).map_or(Value::Null, Value::from))
                .collect();
            effects.push(json!({
                "kind": kind,
                "visible": effect.get("visible"),
                "values": pass.get("constantshadervalues"),
                "combos": pass.get("combos"),
                "textures": used,
            }));
        }
        layer.insert("effects".into(), json!(effects));
        layers.push(Value::Object(layer));
    }
    if !layers.iter().any(|l| l.get("texture").is_some()) {
        return Err("This scene has no pictures Tidemark can draw.".into());
    }

    let view = &source["general"]["orthogonalprojection"];
    let data = json!({
        "width": view["width"].as_f64().unwrap_or(1920.0),
        "height": view["height"].as_f64().unwrap_or(1080.0),
        "clear": source["general"]["clearcolor"],
        "textures": textures.done,
        "layers": layers,
    });
    let data = data.to_string().replace('<', "\\u003c");
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><style>html,body{{margin:0;height:100%;overflow:hidden;background:#000}}\
         canvas{{display:block;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}}</style></head><body><canvas></canvas>\
         <script>const SCENE = {data};\n{PLAYER}</script></body></html>"
    );
    std::fs::write(to.join("index.html"), html).map_err(|e| e.to_string())
}

struct Textures<'a> {
    files: &'a Files,
    to: &'a Path,
    /// What the player needs to know, by texture name.
    done: Map<String, Value>,
    names: HashMap<String, bool>,
}

impl Textures<'_> {
    /// Converts a texture once. Returns its name if the player can use it.
    fn add(&mut self, name: &str) -> Option<String> {
        // Another layer's finished picture, drawn by the player itself.
        if name.starts_with("_rt_imageLayerComposite_") {
            return Some(name.to_owned());
        }
        if let Some(ok) = self.names.get(name) {
            return ok.then(|| name.to_owned());
        }
        let converted = self.write(name);
        self.names.insert(name.to_owned(), converted.is_some());
        converted.map(|v| {
            self.done.insert(name.to_owned(), v);
            name.to_owned()
        })
    }

    fn write(&self, name: &str) -> Option<Value> {
        let picture = decode(&self.files.get(&format!("materials/{name}.tex"))?)?;
        let file = format!("t{}.{}", self.done.len(), picture.ext);
        std::fs::write(self.to.join(&file), &picture.data).ok()?;
        Some(json!({ "file": file, "w": picture.width, "h": picture.height, "repeat": picture.repeat }))
    }
}

struct Picture {
    data: Vec<u8>,
    ext: &'static str,
    width: usize,
    height: usize,
    repeat: bool,
}

/// The largest side any texture may claim, so a damaged file cannot ask for
/// more memory than the computer has.
const LARGEST: usize = 16_384;

fn decode(tex: &[u8]) -> Option<Picture> {
    let mut r = Reader { data: tex, at: 0 };
    if !r.until_zero()?.starts_with(b"TEXV") {
        return None;
    }
    r.until_zero()?;
    let (format, flags) = (r.int()?, r.int()?);
    let (_, _, width, height) = (r.size()?, r.size()?, r.size()?, r.size()?);
    r.int()?;

    let container = r.until_zero()?;
    let images = r.int()?;
    let mut encoded = -1;
    let mut video = false;
    if container >= b"TEXB0003".as_slice() {
        encoded = r.int()?;
    }
    if container >= b"TEXB0004".as_slice() {
        video = r.int()? == 1 && encoded == -1;
    }
    if images < 1 || r.int()? < 1 {
        return None;
    }
    if video {
        r.int()?;
        r.int()?;
        r.until_zero()?;
        r.int()?;
    }
    let (w, h) = (r.size()?, r.size()?);
    if w == 0 || h == 0 || w > LARGEST || h > LARGEST {
        return None;
    }
    let (packed, full) = if container >= b"TEXB0002".as_slice() { (r.int()? == 1, r.size()?) } else { (false, 0) };
    let len = r.size()?;
    let raw = r.bytes(len)?;
    let data = if packed {
        if full > LARGEST * LARGEST * 4 {
            return None;
        }
        lz4_flex::block::decompress(raw, full).ok()?
    } else {
        raw.to_vec()
    };

    let repeat = flags & 2 == 0;
    let ready = |ext, data| Some(Picture { data, ext, width: w, height: h, repeat });
    if video || data.get(4..8) == Some(b"ftyp") {
        return ready("mp4", data);
    }
    match encoded {
        2 => return ready("jpg", data),
        13 => return ready("png", data),
        25 => return ready("gif", data),
        -1 => {}
        _ => return None,
    }

    let rgba = match format {
        0 => data,
        4 => blocks(&data, w, h, Block::Dxt5)?,
        6 => blocks(&data, w, h, Block::Dxt3)?,
        7 => blocks(&data, w, h, Block::Dxt1)?,
        8 => data.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        9 => data.iter().flat_map(|v| [*v, *v, *v, 255]).collect(),
        _ => return None,
    };
    if rgba.len() < w * h * 4 {
        return None;
    }
    // Textures are padded to handy sizes. Only the picture itself is kept.
    let (cw, ch) = (width.clamp(1, w), height.clamp(1, h));
    let mut cropped = Vec::with_capacity(cw * ch * 4);
    for row in rgba.chunks_exact(w * 4).take(ch) {
        cropped.extend_from_slice(&row[..cw * 4]);
    }
    let mut data = vec![];
    let mut png = png::Encoder::new(&mut data, cw as u32, ch as u32);
    png.set_color(png::ColorType::Rgba);
    png.set_compression(png::Compression::Fast);
    png.write_header().ok()?.write_image_data(&cropped).ok()?;
    Some(Picture { data, ext: "png", width: cw, height: ch, repeat })
}

#[derive(Clone, Copy, PartialEq)]
enum Block {
    Dxt1,
    Dxt3,
    Dxt5,
}

/// Unpacks S3 texture compression, which stores pixels in 4 by 4 blocks.
fn blocks(data: &[u8], w: usize, h: usize, kind: Block) -> Option<Vec<u8>> {
    let size = if kind == Block::Dxt1 { 8 } else { 16 };
    let across = w.div_ceil(4);
    if data.len() < across * h.div_ceil(4) * size {
        return None;
    }
    let mut out = vec![0; w * h * 4];
    for (n, block) in data.chunks_exact(size).take(across * h.div_ceil(4)).enumerate() {
        let (bx, by) = (n % across * 4, n / across * 4);
        let color = &block[size - 8..];
        let (c0, c1) = (u16::from_le_bytes([color[0], color[1]]), u16::from_le_bytes([color[2], color[3]]));
        let rgb = |c: u16| {
            let (r, g, b) = (c >> 11, c >> 5 & 63, c & 31);
            [(r << 3 | r >> 2) as i32, (g << 2 | g >> 4) as i32, (b << 3 | b >> 2) as i32]
        };
        let (a, b) = (rgb(c0), rgb(c1));
        let mix = |x: i32, y: i32, d: i32| std::array::from_fn::<i32, 3, _>(|i| (a[i] * x + b[i] * y) / d);
        let four = kind != Block::Dxt1 || c0 > c1;
        let palette = if four { [a, b, mix(2, 1, 3), mix(1, 2, 3)] } else { [a, b, mix(1, 1, 2), [0; 3]] };
        let picks = u32::from_le_bytes(color[4..8].try_into().ok()?);
        let alphas = u64::from_le_bytes(block[..8].try_into().ok()?);
        for i in 0..16 {
            let (x, y) = (bx + i % 4, by + i / 4);
            if x >= w || y >= h {
                continue;
            }
            let pick = (picks >> (i * 2) & 3) as usize;
            let alpha = match kind {
                Block::Dxt1 => if four || pick != 3 { 255 } else { 0 },
                Block::Dxt3 => (alphas >> (i * 4) & 15) as i32 * 17,
                Block::Dxt5 => {
                    let (a0, a1) = (i32::from(block[0]), i32::from(block[1]));
                    match (alphas >> (16 + i * 3) & 7) as i32 {
                        0 => a0,
                        1 => a1,
                        k if a0 > a1 => ((8 - k) * a0 + (k - 1) * a1) / 7,
                        6 => 0,
                        7 => 255,
                        k => ((6 - k) * a0 + (k - 1) * a1) / 5,
                    }
                }
            };
            let at = (y * w + x) * 4;
            let [r, g, b] = palette[pick];
            out[at..at + 4].copy_from_slice(&[r as u8, g as u8, b as u8, alpha as u8]);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpacks_dxt1() {
        // Pure red and pure blue, with the first pixel blue and the rest red.
        let block = [0x00, 0xf8, 0x1f, 0x00, 0b01, 0, 0, 0];
        let out = blocks(&block, 4, 4, Block::Dxt1).unwrap();
        assert_eq!(out[..8], [0, 0, 255, 255, 255, 0, 0, 255]);
        assert!(blocks(&block, 8, 8, Block::Dxt1).is_none());
    }

    #[test]
    fn damaged_files_are_refused_not_crashed_on() {
        let mut pkg = vec![];
        for part in [&8i32.to_le_bytes()[..], b"PKGV0024", &1i32.to_le_bytes(), &1i32.to_le_bytes(), b"a"] {
            pkg.extend_from_slice(part);
        }
        assert!(read_index(&pkg).is_none());
        pkg.extend_from_slice(&0i32.to_le_bytes());
        pkg.extend_from_slice(&(-5i32).to_le_bytes());
        assert!(read_index(&pkg).is_none());
        assert!(decode(b"TEXV0005\0TEXI0001\0\0\0").is_none());
        assert!(decode(b"").is_none());
    }
}
