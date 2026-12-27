//! Turns a Wallpaper Engine scene into a small web wallpaper.
//!
//! A scene is a list of picture layers with effects, packed in a .pkg file.
//! The pictures are converted here to PNG, JPEG or MP4, and the rest is written
//! down as plain data. scene_player.js then draws it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use crate::puppet;

const PLAYER: [&str; 3] =
    [include_str!("scene_shaders.js"), include_str!("scene_particles.js"), include_str!("scene_player.js")];

const DATA: &str = "<script>const SCENE = ";

/// Puts the current player into a converted page. Pages hold only their data,
/// or an older player that this replaces, so updates reach every wallpaper.
pub fn with_player(html: &str) -> Option<String> {
    let start = html.find(DATA)?;
    // The data is one line of JSON, so the first line end closes it.
    let end = start + html[start..].find(";\n")? + 2;
    let old = "canvas{display:block;width:100%;height:100%;object-fit:cover}</style>";
    let top = html[..end].replace(old, "canvas{display:block;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}</style>");
    Some(format!("{top}{}</script></body></html>", PLAYER.join("\n")))
}

type Res<T> = Result<T, String>;

/// A wallpaper's files, then Wallpaper Engine's own if they are on this computer.
struct Files {
    own: Own,
    assets: Option<PathBuf>,
}

/// Where Wallpaper Engine keeps the pictures and effects that wallpapers share:
/// in Steam next to the workshop, or copied beside the wallpaper by hand.
fn find_assets(folder: &Path, chosen: Option<PathBuf>) -> Option<PathBuf> {
    if let Some(chosen) = chosen.filter(|a| is_assets(a)) {
        return Some(chosen);
    }
    let folder = folder.canonicalize().ok()?;
    folder
        .ancestors()
        .take(6)
        .flat_map(|up| [up.join("assets"), up.join("common/wallpaper_engine/assets")])
        .find(|a| is_assets(a))
}

pub fn is_assets(folder: &Path) -> bool {
    folder.join("materials/particle").is_dir()
}

enum Own {
    Package { data: Vec<u8>, index: HashMap<String, (usize, usize)> },
    /// A project that was never packed, as in Wallpaper Engine's "myprojects".
    Folder(PathBuf),
}

impl Files {
    fn open(folder: &Path, scene: &str, assets: Option<PathBuf>) -> Res<Files> {
        let packed = Path::new(scene).with_extension("pkg");
        let own: Res<Own> = match crate::wallpaper_engine::inside(folder, &packed.to_string_lossy()) {
            Some(path) => {
                let data = std::fs::read(path).map_err(|e| e.to_string())?;
                let index = read_index(&data).ok_or("The scene file is damaged.")?;
                Ok(Own::Package { data, index })
            }
            None => Ok(Own::Folder(folder.to_owned())),
        };
        Ok(Files { own: own?, assets: find_assets(folder, assets) })
    }

    fn get(&self, name: &str) -> Option<Vec<u8>> {
        let own = match &self.own {
            Own::Package { data, index } => {
                index.get(name).and_then(|(start, len)| Some(data.get(*start..start.checked_add(*len)?)?.to_vec()))
            }
            Own::Folder(folder) => crate::wallpaper_engine::inside(folder, name).and_then(|p| std::fs::read(p).ok()),
        };
        own.or_else(|| std::fs::read(crate::wallpaper_engine::inside(self.assets.as_deref()?, name)?).ok())
    }

    fn text(&self, name: &str) -> Option<String> {
        String::from_utf8(self.get(name)?).ok()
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
pub fn convert(folder: &Path, scene: &str, to: &Path, assets: Option<PathBuf>) -> Res<()> {
    let files = Files::open(folder, scene, assets)?;
    let source = files.json(scene).ok_or("The scene file can't be read.")?;
    let mut textures = Textures { files: &files, to, done: Map::new(), names: HashMap::new() };
    let mut shaders = Map::new();
    let mut particles = Map::new();
    let mut fonts = Map::new();
    let mut copies = 0;
    let mut copy = |name: &str| -> Option<String> {
        let ext = Path::new(name).extension()?.to_str()?.to_lowercase();
        let file = format!("f{copies}.{ext}");
        std::fs::write(to.join(&file), files.get(name)?).ok()?;
        copies += 1;
        Some(file)
    };
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;

    let mut layers = vec![];
    for object in source["objects"].as_array().into_iter().flatten() {
        // Parents without a picture still move their children.
        let mut layer = Map::new();
        for key in ["id", "parent", "origin", "scale", "angles", "size", "alpha", "color", "brightness", "visible", "colorBlendMode", "name", "parallaxDepth", "text", "volume"] {
            if let Some(v) = object.get(key) {
                layer.insert(key.into(), v.clone());
            }
        }
        let image = object["image"].as_str().unwrap_or("");
        if image.ends_with("util/fullscreenlayer.json") {
            layer.insert("fullscreen".into(), json!(true));
        } else if image.ends_with("util/solidlayer.json") {
            layer.insert("solid".into(), json!(true));
        } else if image.ends_with("util/composelayer.json") || image.ends_with("util/projectlayer.json") {
            layer.insert("compose".into(), json!(true));
        } else if let Some(material) = files.json(image).and_then(|m| files.json(m["material"].as_str()?)) {
            let puppet = files.json(image).and_then(|m| files.get(m["puppet"].as_str()?)).and_then(|d| puppet::read(&d));
            if let Some(data) = puppet {
                let file = format!("p{}.json", layers.len());
                if std::fs::write(to.join(&file), data.to_string()).is_ok() {
                    layer.insert("puppet".into(), json!(file));
                    layer.insert("animations".into(), object["animationlayers"].clone());
                }
            }
            let pass = &material["passes"][0];
            if let Some(name) = pass["textures"][0].as_str().and_then(|t| textures.add(t)) {
                layer.insert("texture".into(), json!(name));
            }
            layer.insert("additive".into(), json!(pass["blending"].as_str() == Some("additive")));
        }

        if object.get("text").is_some() {
            let mut words = Map::new();
            for key in ["font", "pointsize", "padding", "horizontalalign", "limitwidth", "maxwidth", "dropshadow", "dropshadowcolor", "dropshadowoffset", "dropshadowopacity", "dropshadowsize"] {
                if let Some(v) = object.get(key) {
                    words.insert(key.into(), v.clone());
                }
            }
            if let Some(name) = object["font"].as_str().filter(|n| !fonts.contains_key(*n)) {
                if let Some(file) = copy(name) {
                    fonts.insert(name.into(), json!(file));
                }
            }
            layer.insert("words".into(), Value::Object(words));
        }
        if let Some(name) = object["particle"].as_str() {
            add_particles(&files, &mut textures, name, &mut particles, 0);
            layer.insert("particle".into(), json!(name));
            layer.insert("changes".into(), object["instanceoverride"].clone());
        }
        if let Some(list) = object["sound"].as_array() {
            let list: Vec<String> = list.iter().filter_map(|s| copy(s.as_str()?)).collect();
            layer.insert("sounds".into(), json!(list));
            layer.insert("playback".into(), object["playbackmode"].clone());
        }

        let mut effects = vec![];
        for effect in object["effects"].as_array().into_iter().flatten() {
            let file = effect["file"].as_str().unwrap_or("");
            let kind = file.rsplit('/').nth(1).unwrap_or("");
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
                "passes": passes(&files, &mut textures, file, effect, &mut shaders),
                "fbos": files.json(file).map(|f| f["fbos"].clone()),
            }));
        }
        layer.insert("effects".into(), json!(effects));
        layers.push(Value::Object(layer));
    }
    if !layers.iter().any(|l| ["texture", "particle", "words"].iter().any(|k| l.get(*k).is_some())) {
        return Err("This scene has no pictures Tidemark can draw.".into());
    }

    let view = &source["general"]["orthogonalprojection"];
    let data = json!({
        "width": view["width"].as_f64().unwrap_or(1920.0),
        "height": view["height"].as_f64().unwrap_or(1080.0),
        "clear": source["general"]["clearcolor"],
        "textures": textures.done,
        "shaders": shaders,
        "particles": particles,
        "fonts": fonts,
        "camera": {
            "cameraparallax": source["general"]["cameraparallax"],
            "cameraparallaxamount": source["general"]["cameraparallaxamount"],
            "cameraparallaxdelay": source["general"]["cameraparallaxdelay"],
            "cameraparallaxmouseinfluence": source["general"]["cameraparallaxmouseinfluence"],
        },
        "layers": layers,
    });
    let data = data.to_string().replace('<', "\\u003c");
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><style>html,body{{margin:0;height:100%;overflow:hidden;background:#000}}\
         canvas{{display:block;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}}</style></head><body><canvas></canvas>\
         {DATA}{data};\n</script></body></html>"
    );
    std::fs::write(to.join("index.html"), html).map_err(|e| e.to_string())
}

/// The steps of an effect, with the choices this layer made filled in.
/// Nothing if the package does not hold every part of it.
fn passes(files: &Files, textures: &mut Textures, file: &str, chosen: &Value, shaders: &mut Map<String, Value>) -> Option<Vec<Value>> {
    let effect = files.json(file)?;
    let mut list = vec![];
    for (i, step) in effect["passes"].as_array()?.iter().enumerate() {
        if step["command"].is_string() {
            list.push(json!({ "command": step["command"], "source": step["source"], "target": step["target"] }));
            continue;
        }
        let material = files.json(step["material"].as_str()?)?;
        let own = &material["passes"][0];
        let mine = &chosen["passes"][i];
        let shader = own["shader"].as_str()?;
        if !shaders.contains_key(shader) {
            let part = |ext: &str| Some(with_includes(files, &files.text(&format!("shaders/{shader}.{ext}"))?, 0));
            shaders.insert(shader.into(), json!({ "vert": part("vert")?, "frag": part("frag")? }));
        }
        let merge = |key: &str| {
            let mut all = own[key].as_object().cloned().unwrap_or_default();
            all.extend(mine[key].as_object().cloned().unwrap_or_default());
            all
        };
        let count = [own, mine].iter().filter_map(|p| p["textures"].as_array()).map(Vec::len).max().unwrap_or(0);
        let used: Vec<Value> = (0..count)
            .map(|n| {
                let name = mine["textures"][n].as_str().or(own["textures"][n].as_str());
                // Ones that are not here are Wallpaper Engine's own, and the
                // player has stand-ins for those, by name.
                name.map_or(Value::Null, |t| textures.add(t).unwrap_or_else(|| t.to_owned()).into())
            })
            .collect();
        list.push(json!({
            "shader": shader, "target": step["target"], "bind": step["bind"], "textures": used,
            "combos": merge("combos"), "values": merge("constantshadervalues"),
        }));
    }
    Some(list)
}

/// Puts in the pieces an effect shares between its own files. The ones that
/// come with Wallpaper Engine itself stay, and the player has its own.
fn with_includes(files: &Files, source: &str, depth: u32) -> String {
    let line = |line: &str| {
        let name = line.trim().strip_prefix("#include")?.trim().trim_matches('"');
        let own = depth < 4 && name.contains('/');
        own.then(|| files.text(&format!("shaders/{name}"))).flatten().map(|s| with_includes(files, &s, depth + 1))
    };
    source.lines().map(|l| line(l).unwrap_or_else(|| l.to_owned())).collect::<Vec<_>>().join("\n")
}

/// Copies a particle system and the ones it sets off.
fn add_particles(files: &Files, textures: &mut Textures, name: &str, done: &mut Map<String, Value>, depth: u32) {
    if depth > 4 || done.contains_key(name) {
        return;
    }
    let Some(Value::Object(mut def)) = files.json(name) else { return };
    let material = def.get("material").and_then(Value::as_str).and_then(|m| files.json(m)).unwrap_or_default();
    let pass = &material["passes"][0];
    let picture = pass["textures"][0].as_str().unwrap_or("");
    let texture = textures.add(picture);
    let frames = texture.as_ref().and_then(|t| textures.done[t]["frames"].as_array().map(Vec::len));
    def.insert("frames".into(), json!(frames.unwrap_or(1)));
    def.insert("texture".into(), json!(texture));
    def.insert("picture".into(), json!(picture));
    def.insert("additive".into(), json!(pass["blending"].as_str() == Some("additive")));
    def.insert("bright".into(), pass["constantshadervalues"]["ui_editor_properties_overbright"].clone());
    let children: Vec<String> =
        def.get("children").and_then(Value::as_array).into_iter().flatten().filter_map(|c| Some(c["name"].as_str()?.to_owned())).collect();
    done.insert(name.into(), Value::Object(def));
    for child in children {
        add_particles(files, textures, &child, done, depth + 1);
    }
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
        let mut info = json!({ "file": file, "w": picture.width, "h": picture.height, "repeat": picture.repeat });
        if !picture.frames.is_empty() {
            let (w, h) = (picture.width as f32, picture.height as f32);
            info["frames"] = picture.frames.iter().map(|[x, y, fw, fh, t]| json!([x / w, y / h, fw / w, fh / h, t])).collect();
        }
        Some(info)
    }
}

struct Picture {
    data: Vec<u8>,
    ext: &'static str,
    width: usize,
    height: usize,
    repeat: bool,
    /// Left, top, width, height and seconds of each picture on a sheet.
    frames: Vec<[f32; 5]>,
}

/// Sheets of pictures say where each one is at the very end of the file.
fn frames(tex: &[u8]) -> Option<Vec<[f32; 5]>> {
    let at = tex.windows(5).rposition(|w| w == b"TEXS0")?;
    let mut r = Reader { data: tex, at };
    let version = r.until_zero()?;
    let count = r.size().filter(|n| *n <= 4096)?;
    if version >= b"TEXS0003".as_slice() {
        r.bytes(8)?;
    }
    let whole = version < b"TEXS0002".as_slice();
    let mut list = vec![];
    for _ in 0..count {
        let sheet = r.int()?;
        let mut value = |int: bool| {
            let v = r.int()?;
            Some(if int { v as f32 } else { f32::from_bits(v as u32) })
        };
        let time = value(false)?;
        let [x, y, w, _, _, h] = [value(whole)?, value(whole)?, value(whole)?, value(whole)?, value(whole)?, value(whole)?];
        if sheet == 0 && w > 0.0 && h > 0.0 && [x, y, w, h, time].iter().all(|v| v.is_finite()) {
            list.push([x, y, w, h, time.max(0.01)]);
        }
    }
    Some(list)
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
    let frames = if flags & 4 != 0 { frames(tex).unwrap_or_default() } else { vec![] };
    let ready = |ext, data| Some(Picture { data, ext, width: w, height: h, repeat, frames: frames.clone() });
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
        1 => data.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        2 => data
            .chunks_exact(2)
            .flat_map(|p| {
                let [r, g, b] = rgb565(u16::from_le_bytes([p[0], p[1]])).map(|v| v as u8);
                [r, g, b, 255]
            })
            .collect(),
        12 => bc7(&data, w, h)?,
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
    Some(Picture { data, ext: "png", width: cw, height: ch, repeat, frames: frames.clone() })
}

#[derive(Clone, Copy, PartialEq)]
enum Block {
    Dxt1,
    Dxt3,
    Dxt5,
}

fn rgb565(c: u16) -> [i32; 3] {
    let (r, g, b) = (c >> 11, c >> 5 & 63, c & 31);
    [(r << 3 | r >> 2).into(), (g << 2 | g >> 4).into(), (b << 3 | b >> 2).into()]
}

/// The newer block compression, used by some recent wallpapers.
fn bc7(data: &[u8], w: usize, h: usize) -> Option<Vec<u8>> {
    let across = w.div_ceil(4);
    if data.len() < across * h.div_ceil(4) * 16 {
        return None;
    }
    let mut out = vec![0; w * h * 4];
    let mut block = [0u8; 64];
    for (n, part) in data.chunks_exact(16).take(across * h.div_ceil(4)).enumerate() {
        bcdec_rs::bc7(part, &mut block, 16);
        let (x, y) = (n % across * 4, n / across * 4);
        let wide = (w - x).min(4) * 4;
        for row in 0..(h - y).min(4) {
            let at = ((y + row) * w + x) * 4;
            out[at..at + wide].copy_from_slice(&block[row * 16..row * 16 + wide]);
        }
    }
    Some(out)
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
        let (a, b) = (rgb565(c0), rgb565(c1));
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
    fn older_pages_get_the_current_player() {
        let old = "<html><canvas></canvas><script>const SCENE = {\"a\":\"x;y\"};\n(() => { old(); })();</script></body></html>";
        let new = with_player(old).unwrap();
        assert!(new.contains("{\"a\":\"x;y\"};\n"));
        assert!(!new.contains("old()") && new.contains("makeParticles") && new.ends_with("</html>"));
        assert!(with_player("<html>another wallpaper</html>").is_none());
    }

    #[test]
    fn unpacks_bc7_at_odd_sizes() {
        // Mode 5 with both ends at full red and full alpha, so every pixel is red.
        let bits = (1u128 << 5) | (0x7f << 8) | (0x7f << 15) | (0xff << 50) | (0xff << 58);
        let out = bc7(&bits.to_le_bytes().repeat(4), 6, 5).unwrap();
        assert_eq!(out.len(), 6 * 5 * 4);
        assert!(out.chunks_exact(4).all(|p| p == [255, 0, 0, 255]), "{:?}", &out[..4]);
        assert!(bc7(&[0; 16], 8, 8).is_none());
    }

    #[test]
    fn built_in_pictures_come_from_a_nearby_assets_folder() {
        let root = std::env::temp_dir().join(format!("tidemark-assets-{}", std::process::id()));
        let wallpaper = root.join("steamapps/workshop/content/431960/7");
        let assets = root.join("steamapps/common/wallpaper_engine/assets/materials/particle");
        std::fs::create_dir_all(&wallpaper).unwrap();
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("petal.tex"), "real").unwrap();
        std::fs::write(wallpaper.join("scene.json"), "{}").unwrap();
        let files = Files::open(&wallpaper, "scene.json", None).unwrap();
        assert_eq!(files.get("materials/particle/petal.tex").unwrap(), b"real");
        assert_eq!(files.get("scene.json").unwrap(), b"{}");
        assert!(files.get("materials/particle/none.tex").is_none());
        let chosen = root.join("mine");
        std::fs::create_dir_all(chosen.join("materials/particle")).unwrap();
        std::fs::write(chosen.join("materials/particle/petal.tex"), "chosen").unwrap();
        let files = Files::open(&wallpaper, "scene.json", Some(chosen)).unwrap();
        assert_eq!(files.get("materials/particle/petal.tex").unwrap(), b"chosen");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn shared_effect_pieces_are_put_in_place() {
        let root = std::env::temp_dir().join(format!("tidemark-include-{}", std::process::id()));
        std::fs::create_dir_all(root.join("shaders/effects")).unwrap();
        std::fs::write(root.join("shaders/effects/part.h"), "float part;").unwrap();
        // One that includes itself must not go on for ever.
        std::fs::write(root.join("shaders/effects/loop.h"), "#include \"effects/loop.h\"").unwrap();
        let files = Files::open(&root, "scene.json", None).unwrap();
        let out = with_includes(&files, "#include \"common.h\"\n#include \"effects/part.h\"\n#include \"effects/loop.h\"\nx", 0);
        assert!(out.starts_with("#include \"common.h\"\nfloat part;\n") && out.ends_with("\nx"));
        std::fs::remove_dir_all(&root).unwrap();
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
