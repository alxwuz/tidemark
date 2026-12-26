/**
 * The six built-in scenes. The scenes were written for Tidemark.
 * Each one defines `vec3 scene(vec2 uv, vec2 p)`, where uv runs 0..1 and p is
 * centred with y in -0.5..0.5. Nothing loops visibly: time only feeds noise.
 */

const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes;
uniform float uTime;

// Dave Hoskins' sine-free hash (MIT), steady across GPUs.
float hash(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec2 hash2(vec2 p) {
  float n = hash(p);
  return vec2(n, hash(p + n + 7.13));
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = TURN * p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.55;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = TURN * p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
`;

const MAIN = /* glsl */ `
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 c = scene(uv, p);
  // A little noise hides banding in the dark gradients.
  c += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 160.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

const ocean = /* glsl */ `
vec3 sky(float h, float x) {
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(vec3(0.96, 0.62, 0.38), vec3(0.55, 0.52, 0.47), smoothstep(0.0, 0.16, h));
  c = mix(c, vec3(0.14, 0.30, 0.36), smoothstep(0.08, 0.42, h));
  c = mix(c, vec3(0.04, 0.12, 0.17), smoothstep(0.35, 0.95, h));
  c += vec3(0.55, 0.24, 0.06) * exp(-x * x * 5.0) * exp(-h * 9.0);
  return c;
}
float swell(vec2 q) {
  float t = uTime * 0.55, h = 0.0, a = 0.5;
  vec2 dir = vec2(0.35, 1.0);
  for (int i = 0; i < 5; i++) {
    float ph = dot(q, dir) + t + 2.2 * noise(q * 0.45 + float(i) * 3.1);
    h += a * (1.0 - abs(sin(ph)));
    q *= 1.72; a *= 0.47; t *= 1.33;
    dir = TURN * dir;
  }
  return h;
}
vec3 scene(vec2 uv, vec2 p) {
  float horizon = 0.12;
  vec2 sun = vec2(0.34, horizon + 0.055);
  float x = p.x - sun.x;
  if (p.y > horizon) {
    float h = (p.y - horizon) / 0.38;
    vec3 c = sky(h, x);
    float d = length(p - sun);
    c = mix(c, vec3(1.0, 0.86, 0.62), smoothstep(0.052, 0.049, d));
    c += vec3(0.7, 0.36, 0.14) * exp(-d * 9.0) * 0.55;
    float cl = fbm(vec2(p.x * 1.6 + uTime * 0.006, p.y * 9.0 + 3.0));
    float bank = smoothstep(0.5, 0.78, cl) * smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.3, h);
    c = mix(c, mix(vec3(0.28, 0.25, 0.27), vec3(0.95, 0.55, 0.36), exp(-abs(x) * 2.2) * 0.75), bank * 0.6);
    return c;
  }
  float depth = horizon - p.y;
  float z = 0.42 / (depth + 0.012);
  vec2 q = vec2(p.x * z, z) * 1.25;
  float e = 0.012 * z + 0.01;
  float h0 = swell(q);
  vec2 slope = vec2(swell(q + vec2(e, 0.0)) - h0, swell(q + vec2(0.0, e)) - h0) / e;
  // Fine ripples close to the viewer, where the big waves look too smooth.
  float close = exp(-z * 0.42);
  vec2 rq = q * vec2(7.0, 10.0) + vec2(uTime * 0.25, uTime * 0.5);
  slope += (vec2(fbm3(rq + 0.15), fbm3(rq + 40.0)) - 0.45) * (0.5 + 1.6 * close);
  slope *= 0.34 / (1.0 + z * 0.13);
  float facing = clamp(1.0 / (1.0 + z * 0.55) + slope.y * 0.55, 0.0, 1.0);
  float fres = 0.06 + 0.9 * pow(1.0 - facing, 3.0);
  vec3 body = mix(vec3(0.015, 0.09, 0.115), vec3(0.05, 0.33, 0.33), h0 * h0);
  vec3 c = mix(body, sky(0.05 + facing * 0.55 + abs(slope.x) * 0.15, x + slope.x * 0.25), fres * 0.85);
  float path = exp(-pow((x + slope.x * 0.11) / (0.035 + depth * 0.42), 2.0));
  float spark = pow(clamp(0.5 + slope.y * 0.85 + slope.x * 0.2, 0.0, 1.0), 5.0);
  c += vec3(1.0, 0.64, 0.33) * path * (0.10 + spark * 1.5) * smoothstep(0.62, 0.0, depth);
  c = mix(c, sky(0.02, x), exp(-depth * 60.0) * 0.6);
  return c;
}
`;

const rain = /* glsl */ `
// The street outside: soft lamps in a wet, dark blue-green evening.
vec3 street(vec2 p) {
  vec3 c = mix(vec3(0.035, 0.075, 0.09), vec3(0.09, 0.17, 0.19), smoothstep(-0.5, 0.6, p.y));
  c += vec3(0.22, 0.13, 0.06) * exp(-pow((p.y + 0.12) * 3.4, 2.0)) * (0.4 + noise(vec2(p.x * 3.0, 2.0)));
  for (int i = 0; i < 16; i++) {
    float f = float(i);
    vec2 r = hash2(vec2(f, 4.7));
    float s = 0.035 + 0.055 * hash(vec2(f, 9.1));
    vec2 at = vec2(r.x * 2.3 - 1.15, -0.26 + 0.5 * r.y * r.y);
    float drift = hash(vec2(f, 1.3));
    if (drift > 0.62) at.x = mod(at.x + uTime * (drift - 0.5) * 0.12 + 1.3, 2.6) - 1.3;
    float d = length(p - at);
    float disk = smoothstep(s, s * 0.72, d) * (0.65 + 0.35 * smoothstep(s * 0.4, s, d));
    vec3 tint = mix(vec3(1.0, 0.56, 0.2), vec3(1.0, 0.8, 0.52), hash(vec2(f, 2.2)));
    if (hash(vec2(f, 6.6)) > 0.72) tint = vec3(0.35, 0.85, 0.72);
    if (hash(vec2(f, 5.5)) > 0.84) tint = vec3(1.0, 0.27, 0.17);
    c += tint * (disk * 0.36 + exp(-d * 9.0) * 0.07);
  }
  return c;
}
// xy: bend of the light, z: how much of the pixel is water.
vec3 beads(vec2 p, float scale, float seed) {
  vec2 g = TURN * TURN * p * scale, id = floor(g);
  vec2 r = hash2(id + seed);
  float life = fract(uTime * 0.035 * (0.5 + r.x) + r.y);
  float size = (0.07 + 0.30 * r.x * r.x * r.x) * smoothstep(0.0, 0.08, life) * smoothstep(1.0, 0.7, life);
  vec2 d = fract(g) - 0.5 - (hash2(id + seed + 31.0) - 0.5) * (1.0 - 2.0 * size);
  d = d * TURN * TURN;
  d.x *= 1.0 + 0.25 * sin(d.y * 9.0 + r.x * 6.0);
  float m = smoothstep(size, size * 0.6, length(d)) * step(0.35, r.y);
  return vec3(d / max(size, 0.02) * m, m);
}
vec3 runners(vec2 p, float cols, float seed, out float trail) {
  float col = floor(p.x * cols);
  float r = hash(vec2(col, seed));
  float speed = 0.05 + 0.11 * r;
  float y = p.y + uTime * speed + r * 9.0;
  float span = 1.15 + 0.6 * r;
  float cell = floor(y / span);
  float k = hash(vec2(col, cell + seed));
  // Drops stick, then slip, instead of falling evenly.
  float fall = (y / span - cell);
  float head = 0.22 + 0.1 * sin(uTime * (0.6 + r) + k * 40.0) * sin(uTime * 0.37 + k * 9.0);
  float wob = 0.22 * sin(p.y * 13.0 + k * 30.0) + 0.09 * sin(p.y * 37.0 + r * 9.0);
  float x = fract(p.x * cols) - 0.5 - (k - 0.5) * 0.35 - wob * 0.5;
  vec2 d = vec2(x / cols, (fall - head) * span);
  float size = 0.013 + 0.011 * k;
  d.y *= d.y > 0.0 ? 0.62 : 1.0;
  float on = step(0.38, k);
  float m = smoothstep(size, size * 0.6, length(d)) * on;
  trail = smoothstep(size * 0.95, size * 0.35, abs(d.x)) * step(0.0, d.y) * smoothstep(0.75, 0.0, d.y) * on;
  return vec3(d / size * m, m);
}
vec3 scene(vec2 uv, vec2 p) {
  float t1, t2;
  vec3 a = beads(p, 26.0, 1.0);
  vec3 b = beads(p + 3.7, 48.0, 5.0);
  vec3 r1 = runners(p, 9.0, 2.0, t1);
  vec3 r2 = runners(p * 1.35 + 5.0, 11.0, 8.0, t2);
  float trail = max(t1, t2);
  vec2 bend = r1.xy + r2.xy + (a.xy + b.xy * 0.7) * (1.0 - trail);
  float water = clamp(r1.z + r2.z + (a.z + b.z) * (1.0 - trail), 0.0, 1.0);
  vec3 fogged = street(p) * 0.82 + vec3(0.035, 0.055, 0.058) * (0.7 + 0.6 * fbm3(p * 3.0));
  vec3 clear = street(p * 1.05) * 1.2;
  vec3 c = mix(fogged, clear, trail * 0.55);
  // Drops act as tiny lenses, so the street appears flipped inside them.
  vec3 lens = street(p - bend * 0.33) * 1.35 + 0.02;
  lens += vec3(0.5, 0.56, 0.54) * pow(clamp(dot(bend, vec2(-0.5, 0.7)), 0.0, 1.0), 5.0) * 0.6;
  lens *= 1.0 - 0.45 * smoothstep(0.5, 1.0, length(bend));
  return mix(c, lens, water);
}
`;

const aurora = /* glsl */ `
float ridge(float x, float seed, float rough) {
  return fbm(vec2(x * rough + seed, seed * 1.7));
}
vec3 curtain(vec2 p, float seed, float base, vec3 low, vec3 high) {
  float t = uTime * 0.035;
  float fold = fbm3(vec2(p.x * 1.1 + seed + t, seed - t * 0.6)) - 0.45;
  float edge = base + fold * 0.42 + 0.03 * sin(p.x * 7.0 + uTime * 0.12 + seed);
  float h = p.y - edge;
  float rays = noise(vec2((p.x + fold * 0.9) * 26.0 + seed, uTime * 0.16));
  rays = 0.35 + 0.65 * rays * noise(vec2((p.x + fold) * 71.0, uTime * 0.23 + seed));
  float tall = 0.16 + 0.24 * noise(vec2(p.x * 2.1 - t * 2.0, seed));
  float body = smoothstep(-0.05, 0.035, h) * exp(-max(h, 0.0) / tall) * rays;
  float strength = smoothstep(0.25, 0.75, noise(vec2(p.x * 0.9 + t * 1.7, seed + t)));
  return mix(low, high, smoothstep(0.0, tall * 1.9, h)) * body * (0.35 + strength);
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = mix(vec3(0.02, 0.075, 0.10), vec3(0.008, 0.02, 0.045), smoothstep(-0.3, 0.5, p.y));
  vec2 g = p * 74.0, id = floor(g);
  vec2 r = hash2(id);
  float star = smoothstep(0.09, 0.0, length(fract(g) - 0.5 - (r - 0.5) * 0.7)) * step(0.86, r.x);
  c += star * (0.45 + 0.35 * sin(uTime * (0.5 + r.y) + r.y * 40.0)) * smoothstep(-0.25, 0.1, p.y);
  vec3 a = curtain(p, 3.1, 0.02, vec3(0.10, 0.95, 0.52), vec3(0.06, 0.42, 0.50));
  a += curtain(p * vec2(0.8, 1.0), 8.4, 0.13, vec3(0.12, 0.80, 0.62), vec3(0.42, 0.18, 0.30)) * 0.7;
  a += curtain(p * vec2(1.3, 1.0), 15.2, -0.07, vec3(0.32, 0.95, 0.40), vec3(0.05, 0.50, 0.42)) * 0.45;
  c += a * 0.95;
  vec3 glow = vec3(0.03, 0.17, 0.12) * exp(-pow((p.y - 0.0) * 3.0, 2.0));
  c += glow;
  float far = -0.27 + 0.20 * ridge(p.x, 2.0, 1.7);
  c = mix(c, vec3(0.02, 0.065, 0.078) + glow * 0.35, smoothstep(0.003, -0.003, p.y - far));
  float near = -0.44 + 0.22 * ridge(p.x, 7.0, 2.2);
  near += 0.012 * noise(vec2(p.x * 90.0, 1.0));
  c = mix(c, vec3(0.007, 0.022, 0.028), smoothstep(0.003, -0.003, p.y - near));
  return c;
}
`;

const starfield = /* glsl */ `
vec3 layer(vec2 p, float scale, float seed, float bright) {
  vec2 g = p * scale, id = floor(g);
  vec2 r = hash2(id + seed);
  vec2 d = fract(g) - 0.5 - (r - 0.5) * 0.76;
  float mag = pow(hash(id + seed * 2.0 + 0.7), 9.0);
  float tw = 0.75 + 0.25 * sin(uTime * (0.7 + r.x * 1.8) + r.y * 44.0);
  float l = length(d);
  float core = (0.0012 + 0.006 * mag) / (l * l + 0.0011) * smoothstep(0.24, 0.03, l);
  vec3 tint = mix(vec3(1.0, 0.78, 0.58), vec3(0.68, 0.86, 1.0), smoothstep(0.2, 0.8, r.y));
  return tint * core * tw * bright * step(0.42, r.x);
}
vec3 scene(vec2 uv, vec2 p) {
  float a = uTime * 0.004;
  vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * (p - vec2(0.5, -0.7)) + vec2(0.5, -0.7);
  vec3 c = mix(vec3(0.012, 0.03, 0.045), vec3(0.006, 0.012, 0.022), uv.y);
  // A dusty band of the galaxy, crossing on a slant.
  vec2 m = mat2(0.82, 0.57, -0.57, 0.82) * q;
  float wave = 0.09 * (fbm3(vec2(m.x * 1.4, 3.0)) - 0.5);
  float across = m.y + 0.03 + wave;
  float band = exp(-across * across * 26.0);
  float cloud = fbm(m * vec2(2.6, 4.6) + 4.0);
  float dust = smoothstep(0.42, 0.72, fbm(m * vec2(3.4, 7.5) + 17.0)) * exp(-across * across * 90.0);
  vec3 milk = mix(vec3(0.07, 0.20, 0.25), vec3(0.62, 0.44, 0.31), exp(-across * across * 110.0) * cloud * 1.5);
  c += milk * band * (0.18 + cloud * 0.85) * (1.0 - dust * 0.82);
  c += vec3(0.30, 0.07, 0.05) * band * smoothstep(0.62, 0.85, fbm3(m * 5.0 + 30.0)) * 0.7;
  c += layer(q, 13.0, 1.0, 0.75);
  c += layer(q, 29.0, 4.0, 0.42);
  c += layer(q * 1.01 + 2.0, 58.0, 9.0, 0.22 + band * 0.4);
  // Now and then, one falls.
  float n = floor(uTime / 11.0), t = fract(uTime / 11.0) * 11.0;
  vec2 s = hash2(vec2(n, 3.0));
  vec2 from = vec2(s.x * 1.2 - 0.3, 0.18 + 0.3 * s.y), dir = normalize(vec2(-0.8, -0.32 - s.y * 0.3));
  vec2 rel = p - from - dir * t * 0.9;
  float along = dot(rel, -dir), off = abs(dot(rel, vec2(-dir.y, dir.x)));
  float tail = smoothstep(0.24, 0.0, along) * step(0.0, along) * smoothstep(0.0022, 0.0, off);
  c += vec3(0.85, 0.95, 1.0) * tail * smoothstep(0.75, 0.25, t);
  return c;
}
`;

const fog = /* glsl */ `
float pines(float x, float density, float seed, float tall) {
  float best = 0.0;
  for (int k = 0; k < 3; k++) {
    float fx = x * density * (1.0 + float(k) * 0.37) + seed + float(k) * 5.3;
    float id = floor(fx);
    float r = hash(vec2(id, seed + float(k)));
    float d = abs(fract(fx) - 0.5 - (r - 0.5) * 0.3);
    float h = tall * (0.35 + 0.65 * r * r + 0.25 * r);
    // Walking down from the tip, each tier of branches flares out, then steps in.
    float reach = d / 0.34, top = 0.0;
    for (int j = 1; j <= 5; j++) {
      float tier = float(j) / 5.0;
      top = max(top, step(reach, tier) * (1.0 - tier + 0.34 * (1.0 - reach / tier) * (0.4 + tier * 0.6)));
    }
    top = max(top, step(reach, 0.05) * 1.04);
    best = max(best, h * top);
  }
  return best;
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 high = vec3(0.36, 0.50, 0.53), low = vec3(0.86, 0.76, 0.64);
  float glow = exp(-length((p - vec2(0.38, 0.13)) * vec2(0.9, 1.5)) * 2.3);
  vec3 mist = mix(low, high, smoothstep(-0.35, 0.5, p.y)) * 0.86;
  vec3 c = mist + vec3(0.42, 0.27, 0.12) * glow * 0.75;
  float t = uTime * 0.018;
  for (int i = 0; i < 5; i++) {
    float f = float(i), near = f / 4.0;
    float x = p.x + f * 3.17 + uTime * 0.0012 * (f + 1.0);
    float line = 0.15 - near * 0.47 + (0.24 - 0.07 * near) * (fbm(vec2(x * (1.1 + f * 0.25), f * 4.1)) - 0.45);
    float trees = line + pines(x, 58.0 - f * 10.5, f * 7.7 + 1.0, 0.02 + 0.02 * near + 0.105 * near * near);
    vec3 ink = mix(vec3(0.40, 0.50, 0.50), vec3(0.035, 0.105, 0.115), pow(near, 0.75));
    float below = line - p.y;
    // Fog lies thickest at the foot of each ridge.
    float veil = smoothstep(-0.03, 0.24, below) * (0.9 - near * 0.45);
    vec3 hill = mix(ink, mist + vec3(0.25, 0.15, 0.06) * glow, veil);
    c = mix(c, hill, smoothstep(-0.0012, 0.0012, trees - p.y));
    vec2 w = vec2(p.x * (1.1 + near) - t * (1.4 + f * 0.7), p.y * 3.4 + f * 2.3);
    float drift = fbm(w * 1.5 + 0.7 * fbm3(w * 1.7 + t));
    float lane = exp(-pow((p.y - line + 0.09) * 5.5, 2.0));
    c = mix(c, mist * 1.06, smoothstep(0.38, 0.78, drift) * lane * (0.72 - near * 0.28));
  }
  return c;
}
`;

const lofi = /* glsl */ `
// Four ink colours folded through each other, with paper grain.
vec3 scene(vec2 uv, vec2 p) {
  float t = uTime * 0.028;
  vec2 q = p * 0.95;
  vec2 w = vec2(fbm3(q + vec2(t, 1.3)), fbm3(q * 1.1 + vec2(4.1, -t * 0.8)));
  vec2 v = vec2(fbm3(q + w * 1.9 + vec2(1.7 - t * 0.5, 9.2)), fbm3(q + w * 1.6 + vec2(8.3, 2.8 + t * 0.7)));
  float n = fbm3(q * 0.9 + v * 1.8);
  vec3 teal = vec3(0.07, 0.30, 0.31), rust = vec3(0.78, 0.31, 0.17);
  vec3 straw = vec3(0.93, 0.72, 0.40), moss = vec3(0.25, 0.37, 0.24);
  vec3 c = mix(teal, moss, smoothstep(0.25, 0.75, w.x));
  c = mix(c, rust, smoothstep(0.42, 0.68, n + (p.y + p.x * 0.4) * 0.14));
  c = mix(c, straw, smoothstep(0.50, 0.74, v.y + p.y * 0.18 + p.x * 0.08) * 0.92);
  c *= 0.84 + 0.3 * v.x;
  float grain = hash(gl_FragCoord.xy + floor(uTime * 12.0) * 17.0) - 0.5;
  c += grain * 0.075;
  return c * (1.0 - 0.28 * dot(p, p));
}
`;

export interface Scene {
  id: string;
  name: string;
  source: string;
}

const make = (id: string, name: string, body: string): Scene => ({ id, name, source: COMMON + body + MAIN });

export const scenes: Scene[] = [
  make('ocean', 'Ocean', ocean),
  make('rain', 'Rain on glass', rain),
  make('aurora', 'Aurora', aurora),
  make('starfield', 'Starfield', starfield),
  make('fog', 'Drifting fog', fog),
  make('lofi', 'Lo-fi gradient', lofi),
];
