// Runs the effects a scene brings with it. They are written in Wallpaper
// Engine's shader language, close to GLSL but looser, so this rewrites them.
const makeEffectCompiler = (gl) => {
  // Our own versions of the shared helpers that effects expect to include.
  // Theirs lets a single number stand in for a whole colour in these.
  const LOOSE = ['pow', 'max', 'min'].map((f) => ['vec2', 'vec3', 'vec4'].map((t) => `${t} ${f}Any(${t} a, ${t} b) { return ${f}(a, b); }
${t} ${f}Any(${t} a, float b) { return ${f}(a, ${t}(b)); }
${t} ${f}Any(float a, ${t} b) { return ${f}(${t}(a), b); }`).join('\n') + `\nfloat ${f}Any(float a, float b) { return ${f}(a, b); }`).join('\n');

  const COMMON = `
#define mul(a, b) ((b) * (a))
#define frac fract
#define lerp mix
#define saturate(x) clamp(x, 0.0, 1.0)
#define atan2 atan
#define fmod mod
#define ddx dFdx
#define ddy dFdy
#define log10(x) (log(x) / 2.302585)
#define texSample2D(t, c) texture(t, (c).xy)
#define texSample2DLod(t, c, l) textureLod(t, (c).xy, l)
#define CAST2(x) vec2(x)
#define CAST3(x) vec3(x)
#define CAST4(x) vec4(x)
#define CAST3X3(x) mat3(x)
#define rotateVec2(v, a) turnVec2((v).xy, a)
#define CASTI(x) floor(x)
#define CASTF(x) float(x)
#define pow powAny
#define max maxAny
#define min minAny
#define SQRT_2 1.41421356
#define SQRT_3 1.73205081
#define blur13(u, d) blur13a(u, d).rgb
#define blur7(u, d) blur7a(u, d).rgb
#define blur3(u, d) blur3a(u, d).rgb
#define blurRadial13a(u, c, a) blurAround(g_Texture0, u, c, a, 6.0)
#define blurRadial7a(u, c, a) blurAround(g_Texture0, u, c, a, 3.0)
#define blurRadial3a(u, c, a) blurAround(g_Texture0, u, c, a, 1.0)
#define BlendOpacity(b, s, F, o) mix(b, F(b, s), o)
#define BlendDarken(b, s) blendOf(1.0, vec3(b), vec3(s))
#define BlendMultiply(b, s) blendOf(2.0, vec3(b), vec3(s))
#define BlendColorBurn(b, s) blendOf(3.0, vec3(b), vec3(s))
#define BlendLinearBurn(b, s) blendOf(4.0, vec3(b), vec3(s))
#define BlendSubstract(b, s) blendOf(4.0, vec3(b), vec3(s))
#define BlendLighten(b, s) blendOf(6.0, vec3(b), vec3(s))
#define BlendScreen(b, s) blendOf(7.0, vec3(b), vec3(s))
#define BlendColorDodge(b, s) blendOf(8.0, vec3(b), vec3(s))
#define BlendLinearDodge(b, s) blendOf(9.0, vec3(b), vec3(s))
#define BlendAdd(b, s) blendOf(9.0, vec3(b), vec3(s))
#define BlendOverlay(b, s) blendOf(11.0, vec3(b), vec3(s))
#define BlendSoftLight(b, s) blendOf(12.0, vec3(b), vec3(s))
#define BlendHardLight(b, s) blendOf(13.0, vec3(b), vec3(s))
#define BlendLinearLight(b, s) blendOf(15.0, vec3(b), vec3(s))
#define BlendDifference(b, s) blendOf(18.0, vec3(b), vec3(s))
#define BlendExclusion(b, s) blendOf(19.0, vec3(b), vec3(s))
#define BlendNormal(b, s) blendOf(0.0, vec3(b), vec3(s))
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define M_PI 3.14159265359
#define M_PI_F 3.14159265359
#define M_PI_HALF 1.57079632679
#define M_PI_2 6.28318530718
#define blur13a(u, d) blurAlong(g_Texture0, (u).xy, (d).xy, vec3(1.41176470, 3.29411764, 5.17647058), vec4(0.19648255, 0.29690696, 0.09447039, 0.01038136))
#define blur7a(u, d) blurAlong(g_Texture0, (u).xy, (d).xy, vec3(1.18243247, 3.02931212, 0.0), vec4(0.22702703, 0.35, 0.03648649, 0.0))
#define blur3a(u, d) blurAlong(g_Texture0, (u).xy, (d).xy, vec3(0.6, 0.0, 0.0), vec4(0.4, 0.3, 0.0, 0.0))
vec4 blurAround(sampler2D t, vec2 u, vec2 c, float amount, float steps) {
  vec4 sum = vec4(0.0); float total = 0.0;
  for (float i = -steps; i <= steps; i++) {
    float a = i / steps * amount * 0.1, w = exp(-3.0 * i * i / (steps * steps));
    vec2 d = u - c;
    sum += texture(t, c + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a))) * w; total += w;
  }
  return sum / total;
}
// The map that stretches a unit square onto four corners.
mat3 squareToQuad(vec2 a, vec2 b, vec2 c, vec2 d) {
  vec2 e = b - c, f = d - c, s = a - b + c - d;
  float det = e.x * f.y - f.x * e.y;
  det = abs(det) < 1e-6 ? 1e-6 : det;
  float g = (s.x * f.y - f.x * s.y) / det, h = (e.x * s.y - s.x * e.y) / det;
  return mat3(b.x - a.x + g * b.x, b.y - a.y + g * b.y, g, d.x - a.x + h * d.x, d.y - a.y + h * d.y, h, a.x, a.y, 1.0);
}
float ConvertSampleR8(vec4 c) { return c.r; }
vec4 ConvertTexture0Format(vec4 c) { return c; }
vec4 Desaturate(vec3 c, float a) { return vec4(mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))), a), 1.0); }
vec3 ContrastSaturationBrightness(vec3 c, float b, float s, float k) { c *= b; return mix(vec3(0.5), mix(vec3(dot(c, vec3(0.2125, 0.7154, 0.0721))), c, s), k); }
vec4 blurAlong(sampler2D t, vec2 u, vec2 d, vec3 at, vec4 w) {
  vec4 c = texture(t, u) * w.x;
  c += (texture(t, u + d * at.x) + texture(t, u - d * at.x)) * w.y;
  c += (texture(t, u + d * at.y) + texture(t, u - d * at.y)) * w.z;
  return c + (texture(t, u + d * at.z) + texture(t, u - d * at.z)) * w.w;
}
vec2 turnVec2(vec2 v, float a) { float s = sin(a), c = cos(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
float greyscale(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 rgb2hsv(vec3 c) {
  vec4 p = mix(vec4(c.bg, -1.0, 2.0 / 3.0), vec4(c.gb, 0.0, -1.0 / 3.0), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
vec3 DecompressNormal(vec4 n) { vec3 r = n.xyz * 2.0 - 1.0; return normalize(r); }
vec4 DecompressNormalWithMask(vec4 n) { return vec4(n.xy * 2.0 - 1.0, 1.0, n.a); }
vec3 blendOf(float mode, vec3 b, vec3 s) {
  int m = int(mode + 0.5);
  if (m == 1) return min(b, s);
  if (m == 2) return b * s;
  if (m == 3) return 1.0 - min((1.0 - b) / max(s, 0.001), 1.0);
  if (m == 4) return max(b + s - 1.0, 0.0);
  if (m == 5) return greyscale(b) < greyscale(s) ? b : s;
  if (m == 6) return max(b, s);
  if (m == 7) return 1.0 - (1.0 - b) * (1.0 - s);
  if (m == 8) return min(b / max(1.0 - s, 0.001), 1.0);
  if (m == 9 || m == 31) return b + s;
  if (m == 10) return greyscale(b) > greyscale(s) ? b : s;
  if (m == 11) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (m == 12) return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (sqrt(b) - b), step(0.5, s));
  if (m == 13) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s));
  if (m == 15) return clamp(b + 2.0 * s - 1.0, 0.0, 1.0);
  if (m == 18) return abs(b - s);
  if (m == 19) return b + s - 2.0 * b * s;
  if (m == 20) return max(b - s, 0.0);
  return s;
}
vec3 ApplyBlending(float mode, vec3 b, vec3 s, float a) { return mix(b, blendOf(mode, b, s), a); }
#ifndef COMPOSITE
#define COMPOSITE 0
#endif
#ifndef COMPOSITEMONO
#define COMPOSITEMONO 0
#endif
`;
  const COMPOSITE = `
uniform vec3 g_CompositeColor; // {"material":"compositecolor","default":"1 1 1"}
uniform float g_CompositeAlpha; // {"material":"compositealpha","default":1}
uniform vec2 g_CompositeOffset; // {"material":"compositeoffset","default":"0 0"}
vec2 ApplyCompositeOffset(vec2 u, vec2 size) { return u - g_CompositeOffset / size; }
vec4 ApplyComposite(vec4 was, vec4 now) {
#if COMPOSITEMONO
  now.rgb = vec3(greyscale(now.rgb));
#endif
  now.rgb *= g_CompositeColor;
#if COMPOSITE == 1
  now.a *= g_CompositeAlpha;
  return vec4(ApplyBlending(float(BLENDMODE), was.rgb, now.rgb, now.a), max(was.a, now.a));
#elif COMPOSITE == 2
  now.a *= g_CompositeAlpha;
  return vec4(mix(now.rgb, was.rgb, was.a), max(was.a, now.a));
#elif COMPOSITE == 3
  now.a *= g_CompositeAlpha;
  return vec4(now.rgb, now.a * (1.0 - was.a));
#else
  return now;
#endif
}
`;

  const helpers = [...COMMON.matchAll(/^(?:float|vec[234]|mat3|#define) (\w+)\(/gm)].map((m) => m[1]);

  const annotated = (line) => {
    const m = /\/\/\s*(\{.*\})\s*$/.exec(line);
    if (!m) return {};
    try { return JSON.parse(m[1]); } catch { return {}; }
  };

  /** Reads settings, textures and switches out of the comments beside uniforms. */
  function describe(source, about) {
    for (const line of source.split('\n')) {
      const combo = /^\s*\/\/\s*\[COMBO\]\s*(\{.*\})/.exec(line);
      if (combo) {
        try { const c = JSON.parse(combo[1]); about.combos[c.combo] ??= Number(c.default ?? 0); } catch { /* not ours to fix */ }
        continue;
      }
      const u = /^\s*uniform\s+(\w+)\s+(\w+)/.exec(line);
      if (!u) continue;
      const note = annotated(line);
      const slot = /^g_Texture(\d+)$/.exec(u[2]);
      if (slot) about.textures[slot[1]] = { combo: note.combo, fallback: note.default };
      else if (note.material) about.settings[u[2]] = { name: note.material, fallback: note.default };
    }
  }

  /** Whole numbers mix with fractions freely in their language, but not in GLSL. */
  function loosen(source, combos) {
    const inIf = new Set();
    for (const m of source.matchAll(/^\s*#\s*(?:el)?if\b(.*)$/gm)) for (const w of m[1].matchAll(/[A-Za-z_]\w*/g)) inIf.add(w[0]);
    const numbers = (code) =>
      code
        .replace(/(?<![\w.])(\d+)(?![\w.])/g, '$1.0')
        .replace(/\[\s*(\d+)\.0\s*\]/g, '[$1]')
        .replace(/\[([^\[\]]*[A-Za-z_][^\[\]]*)\]/g, '[int($1)]');
    let depth = 0;
    // Names declared with different types in different places are left alone.
    const types = {};
    for (const [, type, name] of source.matchAll(/\b(float|vec[234]|mat[34])\s+(\w+)/g)) types[name] = types[name] && types[name] !== type ? 'mixed' : type;
    return source.split('\n').map((line) => {
      line = line.replace(/\/\/.*$/, '');
      if (/^\s*#\s*require\b/.test(line)) return '';
      if (/^\s*#/.test(line)) {
        const d = /^\s*#\s*define\s+(\w+)\s+(.*)$/.exec(line);
        // Theirs wins over a helper of the same name.
        return d ? `#undef ${d[1]}\n#define ${d[1]} ${inIf.has(d[1]) ? d[2] : numbers(d[2])}` : line;
      }
      line = line.replace(/\bsample\b/g, 'sample_').replace(/\bint\s*\(/g, 'trunc(').replace(/\b(u?int)\s+(?=\w)/g, 'float ');
      line = numbers(line).replace(/\b([A-Z][A-Z0-9_]*)\b/g, (w) => (w in combos ? `float(${w})` : w));
      const inside = depth > 0;
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      return inside ? squeeze(line.replace(/\bconst\s+/g, ''), types) : line;
    }).join('\n');
  }

  const parts = { float: 1, vec2: 2, vec3: 3 };
  /** `vec2 a = <four values>;` keeps the first two in their language. Saying the type does the same here. */
  function squeeze(line, types) {
    let m = /^(\s*)(float|vec2|vec3)(\s+\w+\s*=\s*)([^;]+);\s*$/.exec(line);
    if (!m) {
      // The same for a variable that already has a type, or some of its parts.
      const set = /^(\s*)(\w+)(\.[xyzwrgba]+)?(\s*[-+*/]?=\s*)(?!=)([^;]+);\s*$/.exec(line);
      const count = set && (set[3] ? set[3].length - 1 : parts[types[set[2]]]);
      const type = Object.keys(parts).find((t) => parts[t] === count);
      if (!type) return line;
      m = [line, set[1], '', set[2] + (set[3] ?? '') + set[4], set[5], type];
    }
    let depth = 0;
    for (const c of m[4]) {
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ',' && !depth) return line;
    }
    return `${m[1]}${m[2]}${m[3]}${m[5] ?? m[2]}(${m[4]});`;
  }

  const VARYING = /^\s*varying\s+(\w+)\s+(\w+)\s*(\[[^\]]*\])?\s*;/gm;
  const varyings = (s) => [...s.matchAll(VARYING)].map((m) => ({ type: m[1], name: m[2], size: m[3] ?? '' }));
  const swizzle = { float: '.x', vec2: '.xy', vec3: '.xyz', vec4: '' };

  /** Only the lines that these switches leave in, for finding declarations. */
  function live(source, given) {
    const defines = { ...given };
    const stack = [];
    const value = (expr) => {
      const js = expr
        .replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_, n) => (n in defines ? '1' : '0'))
        .replace(/[A-Za-z_]\w*/g, (n) => String(defines[n] ?? 0));
      if (!/^[\d\s.()!&|=<>+\-*/%]*$/.test(js)) return false;
      try { return !!new Function(`return (${js || 0});`)(); } catch { return false; }
    };
    return source.split('\n').map((line) => {
      const m = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*?)(\/\/.*)?$/.exec(line);
      const on = stack.every((s) => s.on);
      if (!m) {
        const d = on && /^\s*#\s*define\s+(\w+)\s+(-?\d+)\s*(\/\/.*)?$/.exec(line);
        if (d) defines[d[1]] = Number(d[2]);
        return on ? line : '';
      }
      const [, word, rest] = m;
      if (word === 'endif') stack.pop();
      else if (word === 'else' || word === 'elif') {
        const top = stack[stack.length - 1];
        if (top) { top.on = !top.done && (word === 'else' || value(rest)); top.done ||= top.on; }
      } else {
        const yes = word === 'ifdef' ? rest.trim() in defines : word === 'ifndef' ? !(rest.trim() in defines) : value(rest);
        stack.push({ on: yes, done: yes });
      }
      return '';
    }).join('\n');
  }

  const includes = (source) => source.replace(/^\s*#include\s+"([^"]+)".*$/gm, (_, file) => (file === 'common_composite.h' ? COMPOSITE : ''));

  /** Returns { p, uniforms, about }, or null if the effect cannot run here. */
  return function compile(files, wanted, bound) {
    const vert = includes(files.vert.replace(/\r/g, ''));
    const frag = includes(files.frag.replace(/\r/g, ''));
    const about = { combos: {}, textures: {}, settings: {} };
    describe(vert, about);
    describe(frag, about);
    const combos = { ...about.combos };
    for (const [slot, t] of Object.entries(about.textures)) if (t.combo) combos[t.combo] = bound(Number(slot)) ? 1 : 0;
    Object.assign(combos, wanted);
    const own = new Set([...(vert + '\n' + frag).matchAll(/^\s*#\s*define\s+(\w+)/gm)].map((m) => m[1]));
    // GLSL here does not read a missing name as 0, so every one gets a value.
    for (const m of (vert + '\n' + frag).matchAll(/^\s*#\s*(?:el)?if\b(?!def|ndef)(.*)$/gm)) {
      for (const w of m[1].replace(/defined\s*\(?\s*\w+\s*\)?/g, '').matchAll(/[A-Za-z_]\w*/g)) if (!own.has(w[0])) combos[w[0]] ??= 0;
    }
    combos.BLENDMODE ??= 0;
    const defines = Object.entries(combos).filter(([k]) => /^\w+$/.test(k)).map(([k, v]) => `#define ${k} ${Math.trunc(Number(v)) || 0}`).join('\n');
    const head = `#version 300 es\nprecision highp float;\nprecision highp int;\n${defines}\n#undef GLSL\n#define GLSL 1\n`;
    // The switches decide first, so what is left has no branches to confuse things.
    const prepare = (s) => {
      s = loosen(live(s, { ...combos, GLSL: 1 }), combos);
      // One that brings its own copy of a helper keeps it, under another name.
      for (const name of helpers) if (new RegExp(`\\b(float|vec[234]|mat3)\\s+${name}\\s*\\(`).test(s)) s = s.replace(new RegExp(`\\b${name}\\b`, 'g'), `${name}_own`);
      return s;
    };
    let v = prepare(vert), f = prepare(frag);

    const outs = varyings(v), ins = varyings(f);
    v = v.replace(VARYING, 'out $1 $2$3;').replace(/^\s*attribute\s/gm, 'in ');
    // A fragment may name fewer parts than the vertex wrote, or write to its copy.
    const copies = [];
    f = f.replace(VARYING, (_, type, name, size) => {
      const from = outs.find((o) => o.name === name);
      const sent = from?.type ?? type;
      const wide = { float: 1, vec2: 2, vec3: 3, vec4: 4 };
      const short = wide[type] - wide[sent];
      const value = sent === type || size ? `${name}_in` : short > 0 ? `${type}(${name}_in${', 0.0'.repeat(short)})` : `${name}_in${swizzle[type]}`;
      copies.push(`${name} = ${value};`);
      return `in ${sent} ${name}_in${size ?? ''};\n${type} ${name}${size ?? ''};`;
    });
    v = v.replace(/\bout\s+(\w+)\s+(\w+)(\[[^\]]*\])?;/g, 'out $1 $2_in$3;');
    for (const o of outs) v = v.replace(new RegExp(`\\b${o.name}\\b`, 'g'), `${o.name}_in`);
    for (const i of ins) if (!outs.some((o) => o.name === i.name)) v = `out ${i.type} ${i.name}_in${i.size};\n${v}`;
    f = f.replace(/\bvoid\s+main\s*\(\s*(void)?\s*\)/, 'void main_()');
    f = `out vec4 result_;\n#define gl_FragColor result_\n${f}\nvoid main() { ${copies.join(' ')} main_(); }\n`;
    // Helpers use g_Texture0 only through macros, so its declaration may come later.
    const sources = [head + LOOSE + COMMON + v, head + LOOSE + COMMON + f];

    const p = gl.createProgram();
    for (const [i, type] of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].entries()) {
      const s = gl.createShader(type);
      gl.shaderSource(s, sources[i]);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn(`effect skipped: ${files.name}: ${String(gl.getShaderInfoLog(s)).split('\n')[0]}`);
        return null;
      }
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'a_Position');
    gl.bindAttribLocation(p, 1, 'a_TexCoord');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn(`effect skipped: ${files.name}: ${gl.getProgramInfoLog(p)}`);
      return null;
    }
    const uniforms = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const u = gl.getActiveUniform(p, i);
      const name = u.name.replace(/\[0\]$/, '');
      uniforms[name] = { at: gl.getUniformLocation(p, u.name), type: u.type, size: u.size };
    }
    return { p, uniforms, about };
  };
};
