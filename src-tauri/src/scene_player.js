// Draws a converted Wallpaper Engine scene. SCENE is written above by scene.rs.
//
// Texture coordinates run from the top left, as Wallpaper Engine's do. Every
// picture and buffer keeps its first row at v = 0, and only the last step flips.
(() => {
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return;

  // ---- values: plain, bound to a setting, animated or scripted ----

  const settings = {};
  const nums = (v, n, fallback) => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'number') return Array(n).fill(v);
    const list = typeof v === 'string' ? v.trim().split(/\s+/).map(Number) : v && typeof v === 'object' ? [v.x, v.y, v.z ?? 0, v.w ?? 0] : [];
    return list.length && !list.slice(0, n).some(Number.isNaN) ? Array.from({ length: n }, (_, i) => list[i] ?? list[0]) : fallback;
  };

  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const WEMath = {
    smoothStep: (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); },
    mix: (a, b, t) => a + (b - a) * t,
    clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
    deg2rad: Math.PI / 180, rad2deg: 180 / Math.PI,
  };
  let time = 0;
  const engine = {
    get timeOfDay() { const d = new Date(); return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; },
    get runtime() { return time; },
    frametime: 1 / 60, userProperties: {}, canvasSize: { x: SCENE.width, y: SCENE.height },
    isDesktopDevice: () => true, isMobileDevice: () => false, isWallpaper: () => true, isScreensaver: () => false, isRunningInEditor: () => false,
    registerAudioBuffers: (n) => ({ left: Array(n).fill(0), right: Array(n).fill(0), average: Array(n).fill(0) }),
  };
  class Vec { constructor(x = 0, y = 0, z = 0) { if (typeof x === 'string') [x, y, z] = nums(x, 3, [0, 0, 0]); this.x = x; this.y = y; this.z = z; } copy() { return new Vec(this.x, this.y, this.z); } }

  /** Settings a script declares for itself, with the scene's own choices on top. */
  const scriptSettings = (chosen = {}) => () => {
    const out = {};
    const builder = new Proxy({}, {
      get: (_, method) => method === 'finish' ? () => out : (o) => {
        const c = chosen[o.name];
        out[o.name] = c && typeof c === 'object' && 'value' in c ? c.value : c ?? o.value;
        return builder;
      },
    });
    return builder;
  };

  // Scripts belong to the wallpaper. This page is sandboxed, so they stay in here.
  const scripts = new WeakMap();
  function run(source, value) {
    let s = scripts.get(source);
    if (!s) {
      s = { update: null };
      scripts.set(source, s);
      try {
        const code = source.script.replace(/^\s*import\s.*$/gm, '').replace(/\bexport\s+(default\s+)?/g, '');
        s.update = new Function('engine', 'WEMath', 'createScriptProperties', 'Vec2', 'Vec3', 'shared', 'thisLayer', 'thisScene', 'input',
          `${code}\n;return typeof update === 'function' ? update : null;`,
        )(engine, WEMath, scriptSettings(source.scriptproperties), Vec, Vec, {}, {}, {}, { cursorWorldPosition: new Vec() });
      } catch { /* The plain value is used instead. */ }
    }
    if (!s.update) return value;
    try {
      const wasVector = typeof value === 'string' && value.includes(' ');
      return s.update(wasVector ? new Vec(value) : value) ?? value;
    } catch {
      s.update = null;
      return value;
    }
  }

  function animate({ options, relative, ...channels }, value) {
    const length = options?.length || 1;
    let frame = time * (options?.fps || 30);
    if (options?.mode === 'mirror') { frame %= length * 2; if (frame > length) frame = length * 2 - frame; }
    else if (options?.mode === 'single') frame = Math.min(frame, length);
    else frame %= length;
    const at = (keys) => {
      const next = keys.findIndex((k) => k.frame > frame);
      if (next < 0) return keys[keys.length - 1].value;
      if (next === 0) return keys[0].value;
      const a = keys[next - 1], b = keys[next];
      return WEMath.mix(a.value, b.value, WEMath.smoothStep(a.frame, b.frame, frame));
    };
    const list = ['c0', 'c1', 'c2', 'c3'].filter((c) => channels[c]?.length).map((c) => at(channels[c]));
    if (!list.length) return value;
    const base = relative ? nums(value, list.length, list.map(() => 0)) : list.map(() => 0);
    const out = list.map((v, i) => v + base[i]);
    return out.length === 1 ? out[0] : out.join(' ');
  }

  function read(source, fallback) {
    if (source === undefined || source === null) return fallback;
    if (typeof source !== 'object') return source;
    let value = source.value ?? fallback;
    const name = source.user?.name ?? source.user;
    if (typeof name === 'string' && name in settings) {
      value = source.user.condition === undefined ? settings[name] : String(settings[name]) === String(source.user.condition);
    }
    if (source.animation) value = animate({ ...source.animation, relative: source.animation.relative ?? source.relative }, value);
    if (source.script) value = run(source, value);
    return value;
  }
  const number = (source, fallback) => { const v = Number(nums(read(source, fallback), 1, [fallback])[0]); return Number.isFinite(v) ? v : fallback; };
  const vector = (source, n, fallback) => nums(read(source, fallback), n, fallback);
  const shown = (source) => { const v = read(source, true); return v !== false && v !== 0 && v !== 'false'; };

  // ---- WebGL helpers ----

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const VERTEX = 'attribute vec2 p; varying vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  const HEAD = `precision highp float; varying vec2 uv; uniform sampler2D t0, t1, t2; uniform float time, hasMask;
    vec2 turn(vec2 v, float a) { float s = sin(a), c = cos(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
    vec3 blend(int mode, vec3 b, vec3 s) {
      if (mode == 1) return min(b, s);
      if (mode == 2) return b * s;
      if (mode == 3) return 1.0 - min((1.0 - b) / max(s, 0.001), 1.0);
      if (mode == 4) return max(b + s - 1.0, 0.0);
      if (mode == 6) return max(b, s);
      if (mode == 7) return 1.0 - (1.0 - b) * (1.0 - s);
      if (mode == 8) return min(b / max(1.0 - s, 0.001), 1.0);
      if (mode == 9 || mode == 31) return min(b + s, 1.0);
      if (mode == 11) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
      if (mode == 12) return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (sqrt(b) - b), step(0.5, s));
      if (mode == 13) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s));
      if (mode == 18) return abs(b - s);
      if (mode == 19) return b + s - 2.0 * b * s;
      if (mode == 20) return max(b - s, 0.0);
      return s;
    }
    float masked(sampler2D t) { return hasMask > 0.5 ? texture2D(t, uv).r : 1.0; }
    // Four slow waves added up, the same shape for both axes of the sway.
    vec2 wander(float phase, float t) {
      vec4 a = sin(phase + t * vec4(1.0, -0.1616, 0.00833, -0.0002));
      vec4 b = sin(0.4 + phase + t * vec4(-0.5, 0.04167, -0.00139, 0.00002));
      return vec2(dot(a, vec4(1.0)), dot(b, vec4(1.0)));
    }\n`;
  const SHADERS = {
    copy: 'void main() { gl_FragColor = texture2D(t0, uv); }',
    flip: 'void main() { gl_FragColor = vec4(texture2D(t0, vec2(uv.x, 1.0 - uv.y)).rgb, 1.0); }',
    waterripple: `uniform float animationspeed, scale, scrollspeed, scrolldirection, ratio, ripplestrength, aspect;
      void main() {
        float drift = time * animationspeed * animationspeed;
        vec2 go = turn(vec2(0.0, 1.0), scrolldirection) * scrollspeed * scrollspeed * time;
        vec2 size = vec2(aspect, ratio) * scale;
        vec3 a = texture2D(t2, (uv + drift + go) * size).xyz * 2.0 - 1.0;
        vec3 b = texture2D(t2, (uv * 1.333 - drift + go) * size).xyz * 2.0 - 1.0;
        vec3 n = normalize(vec3(a.xy + b.xy, a.z));
        gl_FragColor = texture2D(t0, uv + n.xy * ripplestrength * ripplestrength * masked(t1));
      }`,
    waterwaves: `uniform float speed, scale, exponent, strength, direction;
      void main() {
        vec2 way = turn(vec2(0.0, 1.0), direction);
        float s = sin(time * speed + dot(uv, way) * scale);
        s = pow(abs(s), exponent) * sign(s);
        gl_FragColor = texture2D(t0, uv + vec2(way.y, -way.x) * s * strength * strength * masked(t1));
      }`,
    foliagesway: `uniform float speeduv, power, phase, strength, scale, ratio, scrolldirection, aspect;
      void main() {
        float n = texture2D(t2, uv * scale).g, a = aspect * ratio;
        vec2 lean = turn(uv, scrolldirection), axis = turn(vec2(1.0 / a, a), scrolldirection);
        vec2 w = wander((n * 6.2832 + lean.x * 10.0 + lean.y * 5.0) * phase, speeduv * time);
        gl_FragColor = texture2D(t0, uv + axis * w * strength * strength * 0.005 * masked(t1));
      }`,
    blend: `uniform float amount; uniform int mode;
      void main() {
        vec4 base = texture2D(t0, uv), top = texture2D(t1, uv);
        float a = clamp(amount * top.a * (hasMask > 0.5 ? texture2D(t2, uv).r : 1.0), 0.0, 1.0);
        gl_FragColor = vec4(mix(base.rgb, blend(mode, base.rgb, top.rgb), a), base.a);
      }`,
    scroll: `uniform vec2 repeat, speed;
      void main() { gl_FragColor = texture2D(t0, fract((uv + sign(speed) * speed * speed * time) * repeat)); }`,
    pulse: `uniform float amount; uniform vec3 tintlow, tinthigh; uniform float alphaOn, colorOn;
      void main() {
        vec4 was = texture2D(t0, uv), c = was;
        if (colorOn > 0.5) c.rgb = mix(c.rgb * tintlow, min(c.rgb * tintlow + c.rgb * tinthigh, 1.0), clamp(amount, 0.0, 1.0));
        if (alphaOn > 0.5) c.a *= clamp(amount, 0.0, 1.0);
        gl_FragColor = mix(was, c, masked(t2));
      }`,
    opacity: 'uniform float alpha; void main() { vec4 c = texture2D(t0, uv); gl_FragColor = vec4(c.rgb, c.a * alpha * masked(t1)); }',
    tint: `uniform vec3 color; uniform float alpha; uniform int mode;
      void main() { vec4 c = texture2D(t0, uv); gl_FragColor = vec4(mix(c.rgb, blend(mode, c.rgb, color), alpha * masked(t1)), c.a); }`,
    perspective: `uniform vec4 inset;
      void main() {
        vec2 i = vec2(mix(inset.x, inset.y, uv.y), mix(inset.z, inset.w, uv.x));
        vec2 q = (uv - i) / max(1.0 - 2.0 * i, 0.01);
        vec2 e = step(0.0, q) * step(q, vec2(1.0));
        gl_FragColor = texture2D(t0, clamp(q, 0.0, 1.0)) * vec4(1.0, 1.0, 1.0, e.x * e.y);
      }`,
    // Puts a layer on the picture so far (t0), at its place in the scene.
    place: `uniform vec4 matrix; uniform vec2 offset, view; uniform vec4 color; uniform int mode;
      void main() {
        vec4 base = texture2D(t0, uv);
        vec2 at = vec2(uv.x, 1.0 - uv.y) * view - offset;
        vec2 q = vec2(dot(matrix.xy, at), dot(matrix.zw, at)) + 0.5;
        q.y = 1.0 - q.y;
        vec4 c = texture2D(t1, q) * color;
        vec2 e = step(0.0, q) * step(q, vec2(1.0));
        gl_FragColor = vec4(mix(base.rgb, blend(mode, base.rgb, min(c.rgb, 1.0)), clamp(c.a, 0.0, 1.0) * e.x * e.y), 1.0);
      }`,
  };
  const programs = {};
  function program(name) {
    if (programs[name]) return programs[name];
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, HEAD + SHADERS[name]]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(name, gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    const uniforms = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const u = gl.getActiveUniform(p, i);
      uniforms[u.name] = { at: gl.getUniformLocation(p, u.name), type: u.type };
    }
    return (programs[name] = { p, uniforms });
  }

  /** Runs one full-buffer pass. `target` of null is the screen. */
  function pass(name, target, textures, values = {}) {
    const { p, uniforms } = program(name);
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.buffer : null);
    gl.viewport(0, 0, target ? target.w : canvas.width, target ? target.h : canvas.height);
    textures.forEach((t, i) => {
      if (!uniforms[`t${i}`] || !t) return;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(uniforms[`t${i}`].at, i);
    });
    for (const [key, value] of Object.entries({ time, ...values })) {
      const u = uniforms[key];
      if (!u) continue;
      if (u.type === gl.INT) gl.uniform1i(u.at, value);
      else if (u.type === gl.FLOAT) gl.uniform1f(u.at, value);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, value);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, value);
      else gl.uniform4fv(u.at, value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const powerOf2 = (n) => (n & (n - 1)) === 0;
  function texture(w, h, data, repeat) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (data === null || data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const pot = powerOf2(w) && powerOf2(h);
    const wrap = repeat && pot ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }
  function target(w, h) {
    const t = texture(w, h, null);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { texture: t, buffer, w, h };
  }

  // Buffers are reused between frames. Each size keeps a small pool.
  const pools = {};
  let used = [];
  function borrow(w, h) {
    const pool = (pools[`${w}x${h}`] ??= []);
    const t = pool.pop() ?? target(w, h);
    used.push(t);
    return t;
  }
  function giveBack(t) {
    used = used.filter((u) => u !== t);
    pools[`${t.w}x${t.h}`].push(t);
  }

  /** Smooth random values, for effects that rely on Wallpaper Engine's own noise picture. */
  function noise(normal) {
    const n = 256, height = new Float32Array(n * n);
    for (let cells = 4, level = 0.5; cells <= 64; cells *= 2, level /= 2) {
      const grid = Array.from({ length: cells * cells }, Math.random), step = n / cells;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const gx = Math.floor(x / step), gy = Math.floor(y / step);
        const fx = WEMath.smoothStep(0, 1, x / step - gx), fy = WEMath.smoothStep(0, 1, y / step - gy);
        const g = (i, j) => grid[(j % cells) * cells + (i % cells)];
        height[y * n + x] += level * WEMath.mix(WEMath.mix(g(gx, gy), g(gx + 1, gy), fx), WEMath.mix(g(gx, gy + 1), g(gx + 1, gy + 1), fx), fy);
      }
    }
    const px = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const h = (i, j) => height[((y + j) & 255) * n + ((x + i) & 255)];
      const rgb = normal ? [0.5 + (h(-1, 0) - h(1, 0)) * 4, 0.5 + (h(0, -1) - h(0, 1)) * 4, 1] : [h(0, 0), h(0, 0), h(0, 0)];
      px.set([...rgb.map((v) => clamp01(v) * 255), 255], (y * n + x) * 4);
    }
    return texture(n, n, px, true);
  }
  let plainNoise, normalNoise, white;

  // ---- pictures ----

  // Loaded when first needed: a scene can hold many full-size pictures.
  const pictures = {};
  let loading = 0;
  function picture(name) {
    if (!name) return null;
    const info = SCENE.textures[name];
    if (!info) return null;
    const state = (pictures[name] ??= load(info));
    if (state.video && state.video.readyState >= 2 && !state.video.paused) {
      if (!state.texture) state.texture = texture(state.video.videoWidth, state.video.videoHeight, state.video);
      else {
        gl.bindTexture(gl.TEXTURE_2D, state.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, state.video);
      }
    }
    return state.texture;
  }
  function load(info) {
    const state = { texture: null, video: null };
    if (info.file.endsWith('.mp4')) {
      const v = (state.video = document.createElement('video'));
      Object.assign(v, { crossOrigin: 'anonymous', muted: true, loop: true, playsInline: true, src: info.file });
      v.play().catch(() => {});
      return state;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    loading++;
    img.onerror = () => { loading--; };
    img.onload = () => {
      loading--;
      const most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096);
      const shrink = Math.min(1, most / Math.max(img.naturalWidth, img.naturalHeight));
      let source = img;
      if (shrink < 1) {
        source = document.createElement('canvas');
        source.width = Math.round(img.naturalWidth * shrink);
        source.height = Math.round(img.naturalHeight * shrink);
        source.getContext('2d').drawImage(img, 0, 0, source.width, source.height);
      }
      state.texture = texture(source.naturalWidth ?? source.width, source.naturalHeight ?? source.height, source, info.repeat);
    };

    img.src = info.file;
    return state;
  }

  // ---- layers ----

  const byId = new Map(SCENE.layers.map((l) => [l.id, l]));

  function bufferSize(layer) {
    const [w, h] = layerSize(layer), [sx, sy] = vector(layer.scale, 3, [1, 1, 1]);
    const k = canvas.width / SCENE.width;
    const fit = (size, scale) => Math.min(2048, Math.max(4, Math.ceil((size * Math.max(Math.abs(scale), 0.05) * k) / 16) * 16));
    return layer.fullscreen ? [canvas.width, canvas.height] : [fit(w, sx), fit(h, sy)];
  }
  function layerSize(layer) {
    const info = SCENE.textures[layer.texture];
    return vector(layer.size, 2, info ? [info.w, info.h] : [SCENE.width, SCENE.height]);
  }

  /** Applies a layer's effects. Returns a texture, borrowed or original. */
  function withEffects(layer, source, aspect, depth) {
    let now = source, held = null;
    const [w, h] = bufferSize(layer);
    const step = (name, textures, values) => {
      const out = borrow(w, h);
      pass(name, out, [now, ...textures], { aspect, ...values });
      if (held) giveBack(held);
      held = out;
      now = out.texture;
    };
    for (const e of layer.effects) {
      if (!shown(e.visible)) continue;
      const v = e.values ?? {}, tex = e.textures ?? [], combos = e.combos ?? {};
      const mask = (i) => { const t = picture(tex[i]); return { t: t ?? white, values: { hasMask: t ? 1 : 0 } }; };
      const n = (key, fallback) => number(v[key], fallback);
      if (e.kind === 'waterripple') {
        const m = mask(1);
        step('waterripple', [m.t, picture(tex[2]) ?? normalNoise], { ...m.values, animationspeed: n('animationspeed', 0.15), scale: n('scale', 1), scrollspeed: n('scrollspeed', 0), scrolldirection: n('scrolldirection', 0), ratio: n('ratio', 1), ripplestrength: n('ripplestrength', 0.1) });
      } else if (e.kind === 'waterwaves') {
        const m = mask(1);
        step('waterwaves', [m.t], { ...m.values, speed: n('speed', 5), scale: n('scale', 200), exponent: n('exponent', 1), strength: n('strength', 0.1), direction: n('direction', 0) });
      } else if (e.kind === 'foliagesway') {
        const m = mask(1);
        step('foliagesway', [m.t, picture(tex[2]) ?? plainNoise], { ...m.values, speeduv: n('speeduv', 5), power: 1, phase: n('phase', 0.5), strength: n('strength', 0.4), scale: n('scale', 0.05), ratio: n('ratio', 0.3), scrolldirection: n('scrolldirection', 0) });
      } else if (e.kind === 'blend') {
        const m = mask(7);
        for (let i = 1; i <= (combos.NUMBLENDTEXTURES ?? 1); i++) {
          const amount = n(i === 1 ? 'multiply' : `multiply${i}`, 1);
          if (amount <= 0) continue;
          const other = /^_rt_imageLayerComposite_(\d+)/.exec(tex[i] ?? '');
          const from = other ? depth < 3 && byId.get(Number(other[1])) : null;
          const drawn = from ? drawLayer(from, depth + 1) : null;
          const t = drawn?.texture ?? picture(tex[i]);
          if (t) step('blend', [t, m.t], { ...m.values, amount, mode: combos.BLENDMODE ?? 2 });
          if (drawn?.held) giveBack(drawn.held);
        }
      } else if (e.kind === 'scroll') {
        step('scroll', [], { repeat: vector(v.repeat, 2, [1, 1]), speed: [n('speedx', 0.2), n('speedy', 0.2)] });
      } else if (e.kind === 'pulse') {
        const m = mask(2);
        let amount;
        if (combos.AUDIOPROCESSING) {
          // As if the computer were silent.
          const [lo, hi] = vector(v.audiobounds, 2, [0.5, 1]);
          amount = WEMath.smoothStep(lo, hi, 0) * n('audioamount', 1);
        } else {
          const [lo, hi] = vector(v.bounds, 2, [0, 1]);
          amount = WEMath.smoothStep(lo, hi, Math.sin(time * n('speed', 3) + n('phase', 0)) * 0.5 + 0.5) * n('amount', 1);
          const ns = n('noisespeed', 0.5);
          amount += (0.5 + 0.25 * Math.sin(time * ns * 3.1) + 0.25 * Math.sin(time * ns * 7.3 + 1)) * n('noiseamount', 0);
          amount = Math.max(0, amount) ** n('power', 1);
        }
        step('pulse', [white, m.t], { ...m.values, amount, alphaOn: combos.PULSEALPHA ?? 0, colorOn: combos.PULSECOLOR ?? 1, tintlow: vector(v.tintlow, 3, [1, 1, 1]), tinthigh: vector(v.tinthigh, 3, [1, 1, 1]) });
      } else if (e.kind === 'opacity') {
        const m = mask(1);
        step('opacity', [m.t], { ...m.values, alpha: n('alpha', 1) });
      } else if (e.kind === 'tint') {
        const m = mask(1);
        step('tint', [m.t], { ...m.values, color: vector(v.color, 3, [1, 0, 0]), alpha: n('alpha', 1), mode: combos.BLENDMODE ?? 2 });
      } else if (e.kind === 'perspective') {
        step('perspective', [], { inset: [n('top', 0), n('bottom', 0), n('left', 0), n('right', 0)] });
      }
    }
    return { texture: now, held };
  }

  function drawLayer(layer, depth = 0) {
    const source = layer.solid ? white : picture(layer.texture);
    if (!source) return null;
    const [w, h] = layerSize(layer);
    return withEffects(layer, source, w / h, depth);
  }

  /** Where a layer sits, with its parents applied: turn and scale, then move. */
  function transform(layer, depth = 0) {
    const [x, y] = vector(layer.origin, 3, [0, 0, 0]);
    const [sx, sy] = vector(layer.scale, 3, [1, 1, 1]);
    const a = vector(layer.angles, 3, [0, 0, 0])[2], c = Math.cos(a), s = Math.sin(a);
    const own = [c * sx, -s * sy, s * sx, c * sy, x, y];
    const parent = byId.get(layer.parent);
    if (!parent || depth > 16) return own;
    const p = transform(parent, depth + 1);
    return [
      p[0] * own[0] + p[1] * own[2], p[0] * own[1] + p[1] * own[3],
      p[2] * own[0] + p[3] * own[2], p[2] * own[1] + p[3] * own[3],
      p[0] * x + p[1] * y + p[4], p[2] * x + p[3] * y + p[5],
    ];
  }
  const visible = (layer, depth = 0) => shown(layer.visible) && (depth > 16 || !byId.has(layer.parent) || visible(byId.get(layer.parent), depth + 1));

  function render() {
    let picture = borrow(canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, picture.buffer);
    gl.clearColor(...vector(SCENE.clear, 3, [0, 0, 0]), 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const layer of SCENE.layers) {
      if (!(layer.texture || layer.solid || layer.fullscreen) || !visible(layer)) continue;
      if (layer.fullscreen) {
        const done = withEffects(layer, picture.texture, canvas.width / canvas.height, 0);
        if (done.held) { giveBack(picture); picture = done.held; }
        continue;
      }
      const alpha = number(layer.alpha, 1);
      if (alpha <= 0) continue;
      const drawn = drawLayer(layer);
      if (!drawn) continue;
      const [w, h] = layerSize(layer), [a, b, c, d, x, y] = transform(layer);
      const det = a * d - b * c;
      if (Math.abs(det) > 1e-9) {
        const bright = number(layer.brightness, 1);
        const out = borrow(canvas.width, canvas.height);
        pass('place', out, [picture.texture, drawn.texture], {
          matrix: [d / det / w, -b / det / w, -c / det / h, a / det / h],
          offset: [x, y],
          view: [SCENE.width, SCENE.height],
          color: [...vector(layer.color, 3, [1, 1, 1]).map((v) => v * bright), alpha],
          mode: number(layer.colorBlendMode, 0) || (layer.additive ? 9 : 0),
        });
        giveBack(picture);
        picture = out;
      }
      if (drawn.held) giveBack(drawn.held);
    }
    pass('flip', null, [picture.texture]);
    giveBack(picture);
  }

  // ---- loop ----

  let quality = 1;
  function fit() {
    const cover = Math.max(innerWidth / SCENE.width, innerHeight / SCENE.height) * Math.min(devicePixelRatio, 2);
    const most = Math.sqrt(2.1e6 / (SCENE.width * SCENE.height));
    const k = Math.min(cover, most, 1) * quality;
    const [w, h] = [Math.max(16, Math.round(SCENE.width * k)), Math.max(16, Math.round(SCENE.height * k))];
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    for (const pool of Object.values(pools)) for (const t of pool.splice(0)) { gl.deleteFramebuffer(t.buffer); gl.deleteTexture(t.texture); }
  }

  let last = 0, slow = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    time += Math.min(0.1, Math.max(0, (t - last) / 1000));
    // On a weak graphics chip, trade sharpness for a steady picture.
    slow = ready && t - last > 50 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 12 && quality > 0.55) {
      quality *= 0.7;
      slow = 0;
      fit();
    }
    last = t;
    render();
    // Waits for the graphics chip, so the time above is the real one.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    // Appear in one piece, not picture by picture.
    if (!ready && (!loading || t > 8000)) {
      ready = true;
      canvas.style.opacity = 1;
    }
  }
  const probe = new Uint8Array(4);
  let ready = false;
  addEventListener('resize', fit);
  // The GPU can drop everything, for example after sleep.
  canvas.addEventListener('webglcontextlost', () => setTimeout(() => location.reload(), 500));

  window.wallpaperPropertyListener = {
    applyUserProperties(all) {
      for (const [name, p] of Object.entries(all ?? {})) if (p && 'value' in p) settings[name] = p.value;
      engine.userProperties = settings;
    },
  };
  white = texture(1, 1, new Uint8Array([255, 255, 255, 255]));
  plainNoise = noise(false);
  normalNoise = noise(true);
  fit();
  requestAnimationFrame(loop);
})();
