//! Reads the mesh, bones and animations of a moving character (.mdl).
//!
//! The format is not documented. So nothing is trusted: the mesh is found by
//! checking that its numbers fit together, and if any part does not, the
//! character is simply shown as a still picture.

use serde_json::{json, Value};

const MOST_BONES: usize = 1024;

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
    fn float(&mut self) -> Option<f32> {
        Some(f32::from_le_bytes(self.bytes(4)?.try_into().ok()?)).filter(|v| v.is_finite() && v.abs() < 1e7)
    }
    fn floats(&mut self, n: usize) -> Option<Vec<f32>> {
        (0..n).map(|_| self.float()).collect()
    }
    fn text(&mut self) -> Option<&'a [u8]> {
        let len = self.data.get(self.at..)?.iter().take(4096).position(|b| *b == 0)?;
        let part = self.bytes(len);
        self.at += 1;
        part
    }
}

fn find(data: &[u8], tag: &[u8], from: usize) -> Option<usize> {
    data.get(from..)?.windows(tag.len()).position(|w| w == tag).map(|i| from + i)
}

pub fn read(data: &[u8]) -> Option<Value> {
    if !data.starts_with(b"MDLV") {
        return None;
    }
    let skeleton = find(data, b"MDLS", 0)?;
    let mesh = find_mesh(&data[..skeleton])?;
    let bones = read_bones(data, skeleton)?;
    if mesh.links.iter().any(|b| *b as usize >= bones.len().max(1)) {
        return None;
    }
    let animations = find(data, b"MDLA", skeleton).map(|at| read_animations(data, at, bones.len())).unwrap_or_default();
    Some(json!({
        "places": mesh.places, "links": mesh.links, "weights": mesh.weights, "uvs": mesh.uvs, "corners": mesh.corners,
        "bones": bones, "animations": animations,
    }))
}

#[derive(Default)]
struct Mesh {
    places: Vec<f32>,
    links: Vec<u32>,
    weights: Vec<f32>,
    uvs: Vec<f32>,
    corners: Vec<u16>,
}

/// Looks for "size, vertices, size, triangles" where every number makes sense.
fn find_mesh(data: &[u8]) -> Option<Mesh> {
    let mut r = Reader { data, at: 9 };
    r.bytes(12)?;
    r.text()?;
    let start = r.at;
    (start..start + 160).find_map(|at| [(52, 0), (80, 28)].into_iter().find_map(|(stride, gap)| mesh_at(data, at, stride, gap)))
}

fn mesh_at(data: &[u8], at: usize, stride: usize, gap: usize) -> Option<Mesh> {
    let mut r = Reader { data, at };
    let bytes = r.size()?;
    let count = bytes / stride;
    if bytes % stride != 0 || !(3..=65_535).contains(&count) {
        return None;
    }
    let after = r.at + bytes;
    let mut tail = Reader { data, at: after };
    let corners = tail.size()?;
    if corners == 0 || corners % 6 != 0 {
        return None;
    }
    let corners: Vec<u16> = tail.bytes(corners)?.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    if corners.iter().any(|c| *c as usize >= count) {
        return None;
    }
    let mut mesh = Mesh { corners, ..Default::default() };
    for _ in 0..count {
        mesh.places.extend(r.floats(3)?);
        r.bytes(gap)?;
        for _ in 0..4 {
            mesh.links.push(r.size().filter(|b| *b < MOST_BONES)? as u32);
        }
        let weights = r.floats(4)?;
        let sum: f32 = weights.iter().sum();
        if weights.iter().any(|w| !(-0.01..=1.01).contains(w)) || !(0.9..=1.1).contains(&sum) {
            return None;
        }
        mesh.weights.extend(weights);
        mesh.uvs.extend(r.floats(2)?);
    }
    Some(mesh)
}

fn read_bones(data: &[u8], at: usize) -> Option<Vec<Value>> {
    let mut r = Reader { data, at: at + 9 };
    r.int()?;
    let count = r.size().filter(|n| (1..=MOST_BONES).contains(n))?;
    let mut bones = vec![];
    for _ in 0..count {
        r.text()?;
        r.int()?;
        let parent = r.int()?;
        if r.size()? != 64 {
            return None;
        }
        let at = r.floats(16)?;
        r.text()?;
        bones.push(json!({ "parent": parent, "at": at }));
    }
    Some(bones)
}

/// Keeps every animation that reads cleanly and stops at the first that does not.
fn read_animations(data: &[u8], at: usize, bones: usize) -> Vec<Value> {
    let mut r = Reader { data, at: at + 9 };
    let mut list = vec![];
    let Some(count) = r.int().and_then(|_| r.size()).filter(|n| *n <= 256) else { return list };
    for _ in 0..count {
        // Versions differ in what they leave between animations.
        let from = r.at;
        let found = (from..from + 64).find_map(|at| animation_at(data, at, bones));
        let Some((animation, end)) = found else { break };
        list.push(animation);
        r.at = end;
    }
    list
}

fn animation_at(data: &[u8], at: usize, bones: usize) -> Option<(Value, usize)> {
    let mut r = Reader { data, at };
    let id = r.int().filter(|n| *n > 0)?;
    r.int()?;
    let mut name = r.text()?;
    if name.is_empty() {
        name = r.text()?;
    }
    let mode = std::str::from_utf8(r.text()?).ok().filter(|m| ["loop", "mirror", "single"].contains(m))?;
    let fps = r.float().filter(|f| (0.01..=1000.0).contains(f))?;
    r.int()?;
    r.int()?;
    if r.size()? != bones {
        return None;
    }
    let mut tracks = vec![];
    for _ in 0..bones {
        r.int()?;
        let bytes = r.size()?;
        if bytes % 36 != 0 || bytes > data.len() {
            return None;
        }
        tracks.push((0..bytes / 36).map(|_| r.floats(9)).collect::<Option<Vec<_>>>()?);
    }
    let value = json!({ "id": id, "name": String::from_utf8_lossy(name), "mode": mode, "fps": fps, "tracks": tracks });
    Some((value, r.at))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A square on one bone that slides, laid out as the format is understood.
    fn sample() -> Vec<u8> {
        let mut d = b"MDLV0013\0".to_vec();
        let int = |d: &mut Vec<u8>, v: i32| d.extend(v.to_le_bytes());
        let float = |d: &mut Vec<u8>, v: f32| d.extend(v.to_le_bytes());
        for v in [0, 1, 1] {
            int(&mut d, v);
        }
        d.extend(b"materials/a.json\0");
        int(&mut d, 0);
        int(&mut d, 0x0180_0009);
        int(&mut d, 52 * 4);
        for (x, y) in [(-1.0, 1.0), (1.0, 1.0), (1.0, -1.0), (-1.0, -1.0)] {
            for v in [x * 50.0, y * 50.0, 0.0] {
                float(&mut d, v);
            }
            for _ in 0..4 {
                int(&mut d, 0);
            }
            for v in [1.0, 0.0, 0.0, 0.0, (x + 1.0) / 2.0, (1.0 - y) / 2.0] {
                float(&mut d, v);
            }
        }
        int(&mut d, 12);
        for i in [0u16, 1, 2, 0, 2, 3] {
            d.extend(i.to_le_bytes());
        }
        d.extend(b"MDLS0002\0");
        int(&mut d, 0);
        int(&mut d, 1);
        d.extend(b"root\0");
        int(&mut d, 0);
        int(&mut d, -1);
        int(&mut d, 64);
        for i in 0..16 {
            float(&mut d, if i % 5 == 0 { 1.0 } else { 0.0 });
        }
        d.push(0);
        d.extend(b"MDLA0001\0");
        int(&mut d, 0);
        int(&mut d, 1);
        int(&mut d, 7);
        int(&mut d, 0);
        d.extend(b"slide\0loop\0");
        float(&mut d, 30.0);
        for v in [2, 0, 1, 0, 72] {
            int(&mut d, v);
        }
        for x in [0.0, 10.0] {
            for v in [x, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0] {
                float(&mut d, v);
            }
        }
        d
    }

    #[test]
    fn reads_mesh_bones_and_animation() {
        let v = read(&sample()).unwrap();
        assert_eq!(v["corners"], json!([0, 1, 2, 0, 2, 3]));
        assert_eq!(v["bones"][0]["parent"], -1);
        assert_eq!(v["animations"][0]["id"], 7);
        assert_eq!(v["animations"][0]["tracks"][0][1][0], 10.0);
    }

    #[test]
    fn cut_off_files_never_crash() {
        let d = sample();
        for n in 0..d.len() {
            let _ = read(&d[..n]);
        }
    }
}
