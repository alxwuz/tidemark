// Draws a converted Wallpaper Engine scene. SCENE is written above by scene.rs.
//
// Texture coordinates run from the top left, as Wallpaper Engine's do. Every
// picture and buffer keeps its first row at v = 0, and only the last step flips.
(() => {
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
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
  const input = { cursorWorldPosition: { x: 0, y: 0, z: 0 }, cursorScreenPosition: { x: 0, y: 0 }, cursorLeftDown: false };
  const engine = {
    get timeOfDay() { const d = new Date(); return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; },
    get runtime() { return time; },
    frametime: 1 / 60, userProperties: {}, canvasSize: { x: SCENE.width, y: SCENE.height },
    setTimeout: (f, ms = 0) => { const id = setTimeout(f, ms); return () => clearTimeout(id); },
    setInterval: (f, ms = 0) => { const id = setInterval(f, Math.max(ms, 16)); return () => clearInterval(id); },
    isDesktopDevice: () => true, isMobileDevice: () => false, isWallpaper: () => true, isScreensaver: () => false, isRunningInEditor: () => false,
    registerAudioBuffers: (n) => ({ left: Array(n).fill(0), right: Array(n).fill(0), average: Array(n).fill(0) }),
  };
  class Vec {
    constructor(x = 0, y = 0, z = 0) { if (typeof x === 'string') [x, y, z] = nums(x, 3, [0, 0, 0]); this.x = x; this.y = y; this.z = z; }
    copy() { return new Vec(this.x, this.y, this.z); }
    #with(o, f) { const v = typeof o === 'number' ? { x: o, y: o, z: o } : o; return new Vec(f(this.x, v.x), f(this.y, v.y), f(this.z, v.z ?? 0)); }
    add(o) { return this.#with(o, (a, b) => a + b); }
    subtract(o) { return this.#with(o, (a, b) => a - b); }
    multiply(o) { return this.#with(o, (a, b) => a * b); }
    divide(o) { return this.#with(o, (a, b) => a / b); }
    mix(o, t) { return this.#with(o, (a, b) => a + (b - a) * t); }
    length() { return Math.hypot(this.x, this.y, this.z); }
    normalize() { return this.divide(this.length() || 1); }
    toString() { return `${this.x} ${this.y} ${this.z}`; }
  }

  /** What scripts see of a layer. Setting something replaces the layer's own value. */
  const handles = new Map();
  function handle(layer) {
    if (!layer) return null;
    if (!handles.has(layer)) {
      const h = { name: layer.name ?? '', id: layer.id, getParent: () => handle(byId.get(layer.parent)), getChildren: () => SCENE.layers.filter((l) => l.parent === layer.id).map(handle), play() {}, pause() {}, stop() {}, isPlaying: () => true };
      // A value that a script or setting works out keeps doing so after another script sets it.
      const put = (key, v) => { if (layer[key]?.script) layer[key].value = v; else layer[key] = v; };
      for (const key of ['origin', 'scale', 'angles']) {
        Object.defineProperty(h, key, { get: () => new Vec(...vector(layer[key], 3, key === 'scale' ? [1, 1, 1] : [0, 0, 0])), set: (v) => put(key, String(v)) });
      }
      for (const [key, fallback] of [['visible', true], ['alpha', 1], ['text', ''], ['color', '1 1 1']]) {
        Object.defineProperty(h, key, { get: () => read(layer[key], fallback), set: (v) => put(key, v) });
      }
      handles.set(layer, h);
    }
    return handles.get(layer);
  }
  const scene = {
    // By place in the list, or by name.
    getLayer: (which) => handle(typeof which === 'number' ? SCENE.layers[which] : SCENE.layers.find((l) => l.name === which)),
    getLayerByID: (id) => handle(byId.get(Number(id))),
    getLayerCount: () => SCENE.layers.length,
    getLayerIndex: (which) => SCENE.layers.findIndex((l) => l.name === which || handles.get(l) === which),
    enumerateLayers: () => SCENE.layers.map(handle),
  };
  const sharedState = {};
  let owner = null;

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
  const scripts = new Map();
  let frameNumber = 0;
  const loose = (value) => (typeof value === 'string' && /^\s*-?[\d.]+(\s+-?[\d.]+)+\s*$/.test(value) ? new Vec(value) : value);
  function run(source, value) {
    let s = scripts.get(source);
    if (!s) {
      s = { update: null, change: null, layer: owner, busy: true, frame: -1, value };
      scripts.set(source, s);
      try {
        const code = source.script.replace(/^\s*import\s.*$/gm, '').replace(/\bexport\s+(default\s+)?/g, '');
        const names = ['update', 'init', 'applyUserProperties'];
        const made = new Function('engine', 'WEMath', 'createScriptProperties', 'Vec2', 'Vec3', 'shared', 'thisLayer', 'thisScene', 'thisObject', 'input', 'console',
          `${code}\n;return { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : null`).join(', ')} };`,
        )(engine, WEMath, scriptSettings(source.scriptproperties), Vec, Vec, sharedState, handle(owner) ?? {}, scene, handle(owner) ?? {}, input, { log() {}, error() {}, warn() {} });
        if (made.init) value = made.init(loose(value)) ?? value;
        s.value = value;
        s.update = made.update;
        s.change = made.applyUserProperties;
        s.change?.(Object.assign({}, settings));
      } catch { /* The plain value is used instead. */ }
      s.busy = false;
    }
    // Once a frame is enough, and a script that looks at its own value must not start itself again.
    if (!s.update) return s.value ?? value;
    if (s.busy || s.frame === frameNumber) return s.value;
    s.frame = frameNumber;
    s.busy = true;
    try {
      s.value = s.update(loose(value)) ?? value;
    } catch {
      s.update = null;
      s.value = value;
    }
    s.busy = false;
    return s.value;
  }
  /** Tells every script which of the wallpaper's settings changed. */
  function tellScripts(changed) {
    for (const s of scripts.values()) {
      try { s.change?.(changed); } catch { s.change = null; }
    }
  }
  /** Runs something on behalf of a layer, so its scripts know which one they belong to. */
  function as(layer, what) {
    const before = owner;
    owner = layer;
    try { return what(); } finally { owner = before; }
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

  const wholeScreen = gl.createVertexArray();
  gl.bindVertexArray(wholeScreen);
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
    // The part of the picture that lies under a layer, for layers that change what is behind them.
    under: `uniform vec4 forward; uniform vec2 offset, view;
      void main() {
        vec2 q = vec2(uv.x, 1.0 - uv.y) - 0.5;
        vec2 at = (vec2(dot(forward.xy, q), dot(forward.zw, q)) + offset) / view;
        gl_FragColor = vec4(texture2D(t0, vec2(at.x, 1.0 - at.y)).rgb, 1.0);
      }`,
    // One picture out of a sheet of them.
    frame: 'uniform vec4 cell; void main() { gl_FragColor = texture2D(t0, cell.xy + uv * cell.zw); }',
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

  function texture(w, h, data, repeat) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (data === null || data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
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
  // Stand-ins for the shared gradients: one that grows from the middle out, and strips of colour.
  const RAMPS = [
    [/fire|ferro|swamp/, ['#000000', '#5a0a00', '#d8430c', '#ffb02e', '#fff6d0']],
    [/ice|ghost/, ['#00040c', '#0b3a78', '#35a4e8', '#c4f1ff', '#ffffff']],
    [/neon|irid/, ['#1a0633', '#e0218a', '#ff7a3d', '#38e0c8', '#3b6bff']],
    [/rainbow/, ['#ff2020', '#ffe020', '#20e040', '#20c0ff', '#a040ff', '#ff2080']],
    [/swipe/, ['#000000', '#ffffff', '#000000']],
    [/./, ['#000000', '#ffffff']],
  ];
  const ramps = {};
  function gradient(name) {
    if (!ramps[name]) {
      const c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = c.height = 256;
      const round = /blend_gradient/.test(name);
      const colours = round ? (/reverse/.test(name) ? ['#ffffff', '#000000'] : ['#000000', '#ffffff']) : RAMPS.find(([words]) => words.test(name))[1];
      const f = round ? g.createRadialGradient(128, 128, 0, 128, 128, 181) : g.createLinearGradient(0, 0, 256, 0);
      colours.forEach((colour, i) => f.addColorStop(i / (colours.length - 1), colour));
      g.fillStyle = f;
      g.fillRect(0, 0, 256, 256);
      ramps[name] = texture(256, 256, c, false);
    }
    return ramps[name];
  }
  let plainNoise, normalNoise, white, black, flat;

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

  // ---- effects the scene brought with it, see scene_shaders.js ----

  const compile = makeEffectCompiler(gl);
  const compiled = new Map();
  const quads = {};
  function quad(w, h, whole) {
    const key = whole ? 'whole' : `${w}x${h}`;
    if (!quads[key]) {
      const v = (quads[key] = gl.createVertexArray());
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      // Steps that place themselves get plain screen corners, the rest get the layer's own size.
      const [x, y] = whole ? [1, -1] : [w / 2, h / 2];
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-x, y, 0, 0, 0, x, y, 0, 1, 0, -x, -y, 0, 0, 1, x, -y, 0, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    }
    gl.bindVertexArray(quads[key]);
  }

  /** Every program an effect needs, or null if any part of it cannot run. */
  function programsFor(e) {
    if (!e.passes) return null;
    if (!compiled.has(e)) {
      const list = e.passes.map((q) => {
        if (q.command) return { command: true };
        const files = SCENE.shaders?.[q.shader];
        return files?.vert && files?.frag ? compile({ ...files, name: q.shader }, q.combos ?? {}, (slot) => !!q.textures?.[slot] || !!q.bind?.some((b) => b.index === slot)) : null;
      });
      compiled.set(e, list.every(Boolean) ? list : null);
    }
    return compiled.get(e);
  }

  /** Runs one effect. Sizes given to it are the ones it was made for, not ours. */
  function runEffect(e, programs, start, w, h, size, layer, depth) {
    const buffers = {};
    const borrowed = [];
    for (const f of e.fbos ?? []) {
      const by = Math.max(1, f.scale ?? 1);
      buffers[f.name] = borrow(Math.max(2, Math.round(w / by)), Math.max(2, Math.round(h / by)));
    }
    let now = start, held = null;
    const helpers = [];
    const named = (name) => {
      if (!name) return null;
      if (name === 'previous') return now;
      if (buffers[name]) return buffers[name].texture;
      const other = /^_rt_imageLayerComposite_(\d+)/.exec(name);
      if (other) {
        const from = depth < 3 ? byId.get(Number(other[1])) : null;
        if (from === layer) return start;
        const drawn = from && drawLayer(from, depth + 1);
        if (drawn?.held) helpers.push(drawn.held);
        return drawn?.texture ?? null;
      }
      if (name.startsWith('_rt_')) return behind ?? now;
      if (name === 'util/white') return white;
      if (/^util\/(noise|clouds_256|perlin_256)$/.test(name) && !SCENE.textures[name]) return plainNoise;
      if (name === 'util/black') return (black ??= texture(1, 1, new Uint8Array([0, 0, 0, 255])));
      if (/^util\/(flatnormal|noflow)$/.test(name)) return (flat ??= texture(1, 1, new Uint8Array([128, 128, name.endsWith('normal') ? 255 : 0, 255])));
      return picture(name) ?? (/^gradient\//.test(name) ? gradient(name) : /normal/.test(name) ? normalNoise : null);
    };

    e.passes.forEach((q, i) => {
      const out = q.target && buffers[q.target] ? buffers[q.target] : borrow(w, h);
      if (q.command) {
        pass('copy', out, [named(q.source ?? 'previous')]);
      } else {
        const { p, uniforms, about } = programs[i];
        const slots = {};
        for (const n of Object.keys(about.textures)) {
          const bind = q.bind?.find((b) => b.index === Number(n));
          slots[n] = (q.textures?.[n] && named(q.textures[n])) || (bind && named(bind.name)) || (n === '0' ? now : named(about.textures[n].fallback)) || white;
        }
        gl.useProgram(p);
        gl.bindFramebuffer(gl.FRAMEBUFFER, out.buffer);
        gl.viewport(0, 0, out.w, out.h);
        Object.entries(slots).forEach(([n, t]) => {
          if (!uniforms[`g_Texture${n}`]) return;
          gl.activeTexture(gl.TEXTURE0 + Number(n));
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.uniform1i(uniforms[`g_Texture${n}`].at, Number(n));
        });
        const [vw, vh] = size;
        const place = layer.fullscreen ? [vw, 0, 0, vh, vw / 2, vh / 2] : transform(layer);

        for (const [name, u] of Object.entries(uniforms)) {
          const set = (list) => {
            if (u.type === gl.FLOAT) u.size > 1 ? gl.uniform1fv(u.at, new Float32Array(u.size)) : gl.uniform1f(u.at, list[0]);
            else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, list.slice(0, 2));
            else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, list.slice(0, 3));
            else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.at, list.slice(0, 4));
            else if (u.type === gl.INT || u.type === gl.BOOL) gl.uniform1i(u.at, list[0]);
            else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.at, false, list);
          };
          const slot = /^g_Texture(\d+)Resolution$/.exec(name);
          const about2 = about.settings[name];
          if (/^g_Texture\d+$/.test(name)) continue;
          if (about2) {
            const count = { [gl.FLOAT]: 1, [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 }[u.type] ?? 1;
            const zero = Array(count).fill(0);
            set(nums(read(q.values?.[about2.name], about2.fallback ?? zero), count, zero));
          } else if (slot) {
            const info = SCENE.textures[q.textures?.[slot[1]]];
            const [a, b] = info && slot[1] !== '0' ? [info.w, info.h] : size;
            set([a, b, a, b]);
          } else if (name === 'g_Time') set([time]);
          else if (name === 'g_ModelViewProjectionMatrix') set([2 / vw, 0, 0, 0, 0, -2 / vh, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
          else if (name === 'g_ModelViewProjectionMatrixInverse') set([vw / 2, 0, 0, 0, 0, -vh / 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
          else if (/^g_Effect\w*ProjectionMatrix$/.test(name) && !layer.fullscreen) {
            const [a, b, c, d, x, y] = place, [W, H] = [SCENE.width / 2, SCENE.height / 2];
            set([a / W, -c / H, 0, 0, b / W, -d / H, 0, 0, 0, 0, 1, 0, x / W - 1, 1 - y / H, 0, 1]);
          } else if (/Matrix/.test(name) && u.type === gl.FLOAT_MAT4) set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
          else if (/^g_PointerPosition/.test(name)) set([pointer.x, 1 - pointer.y]);
          else if (name === 'g_ParallaxPosition') set([0.5, 0.5]);
          else if (name === 'g_TextureReductionScale' || name === 'g_Alpha' || name === 'g_UserAlpha' || name === 'g_Brightness') set([1]);
          else if (name === 'g_Color4') set([1, 1, 1, 1]);
          else if (name === 'g_Color') set([1, 1, 1]);
          else if (name === 'g_TexelSize') set([1 / vw, 1 / vh]);
          else if (name === 'g_TexelSizeHalf') set([0.5 / vw, 0.5 / vh]);
          else if (name === 'g_Screen') set([SCENE.width, SCENE.height, SCENE.width / SCENE.height]);
          else if (name === 'g_Daytime') set([engine.timeOfDay]);
          else if (name === 'g_Frametime') set([engine.frametime]);
          else set([0, 0, 0, 0]);
        }
        quad(vw, vh, !uniforms.g_ModelViewProjectionMatrix);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(wholeScreen);
      }
      if (!buffers[q.target]) {
        if (held) borrowed.push(held);
        held = out;
        now = out.texture;
      }
    });
    for (const b of [...Object.values(buffers), ...borrowed, ...helpers]) giveBack(b);
    return { texture: now, held };
  }

  // ---- mouse: 0..1 from the top left, eased so layers glide ----

  const pointer = { x: 0.5, y: 0.5, toX: 0.5, toY: 0.5, seen: false };
  const camera = SCENE.camera ?? {};
  function movePointer(dt) {
    const ease = 1 - Math.exp(-dt / Math.max(0.02, number(camera.cameraparallaxdelay, 0.1)));
    pointer.x += (pointer.toX - pointer.x) * ease;
    pointer.y += (pointer.toY - pointer.y) * ease;
    input.cursorWorldPosition = new Vec(pointer.x * SCENE.width, (1 - pointer.y) * SCENE.height, 0);
  }
  /** How far depth moves a layer at x, y: out from the middle, even with the mouse still, and then with the mouse. */
  function parallax(layer, x, y) {
    if (!read(camera.cameraparallax, false)) return [0, 0];
    const [dx, dy] = vector(layer.parallaxDepth, 2, [1, 1]);
    const amount = number(camera.cameraparallaxamount, 0.5);
    const mouse = number(camera.cameraparallaxmouseinfluence, 0.5) * 0.12;
    return [
      (x - SCENE.width / 2 + (0.5 - pointer.x) * SCENE.width * mouse) * amount * dx,
      (y - SCENE.height / 2 + (pointer.y - 0.5) * SCENE.height * mouse) * amount * dy,
    ];
  }

  // ---- text ----

  const fonts = {};
  function font(name) {
    if (!name) return 'sans-serif';
    if (name.startsWith('systemfont_')) return `"${name.slice(11).replace(/_/g, ' ')}", ${/consol|mono|courier/i.test(name) ? 'monospace' : 'sans-serif'}`;
    const file = SCENE.fonts?.[name];
    if (!file) return 'sans-serif';
    if (!fonts[name]) {
      const f = (fonts[name] = { family: `f${Object.keys(fonts).length}`, ready: false });
      loading++;
      const face = new FontFace(f.family, `url("${file}")`);
      face.load().then(() => { document.fonts.add(face); f.ready = true; }).catch(() => {}).finally(() => { loading--; for (const t of texts.values()) t.key = ''; });
    }
    return `"${fonts[name].family}", sans-serif`;
  }
  const texts = new Map();
  /** Draws a text layer into a picture, again only when something about it changed. */
  function words(layer) {
    let t = texts.get(layer);
    if (!t) texts.set(layer, (t = { key: null, texture: null, w: 1, h: 1, checked: -1 }));
    if (time - t.checked < 0.2 && t.key) return t;
    t.checked = time;
    const s = layer.words;
    // eslint-disable-next-line no-control-regex
    const text = String(read(layer.text ?? s.text, '') ?? '').replace(/[\0-\x08]/g, '').slice(0, 2000);
    const px = Math.min(400, number(s.pointsize, 32) * 3.55);
    const color = vector(layer.color, 3, [1, 1, 1]);
    const key = [text, px, color, font(s.font)].join('|');
    if (key === t.key) return t;
    t.key = key;
    if (!text.trim()) { t.texture = null; return t; }
    const c = document.createElement('canvas'), g = c.getContext('2d');
    const style = `${px}px ${font(s.font)}`;
    g.font = style;
    const pad = nums(s.padding, 1, [32])[0] + (read(s.dropshadow, false) ? number(s.dropshadowsize, 8) * 2 : 0);
    const most = read(s.limitwidth, false) ? number(s.maxwidth, 500) * 3.55 : Infinity;
    const lines = [];
    for (const line of text.split('\n')) {
      let sofar = '';
      for (const piece of most < Infinity ? line.split(/(?<=\s)/) : [line]) {
        if (sofar && g.measureText(sofar + piece).width > most) { lines.push(sofar); sofar = ''; }
        sofar += piece;
      }
      lines.push(sofar);
    }
    const wide = Math.max(...lines.map((l) => g.measureText(l).width));
    c.width = Math.min(4096, Math.ceil(wide + pad * 2));
    c.height = Math.min(4096, Math.ceil(lines.length * px * 1.2 + pad * 2));
    g.font = style;
    g.textBaseline = 'middle';
    const align = s.horizontalalign ?? 'center';
    g.textAlign = align;
    g.fillStyle = `rgb(${color.map((v) => Math.round(clamp01(v) * 255)).join(' ')})`;
    if (read(s.dropshadow, false)) {
      const sc = vector(s.dropshadowcolor, 3, [0, 0, 0]).map((v) => Math.round(v * 255));
      g.shadowColor = `rgb(${sc.join(' ')} / ${number(s.dropshadowopacity, 1)})`;
      g.shadowBlur = number(s.dropshadowsize, 8);
      [g.shadowOffsetX, g.shadowOffsetY] = vector(s.dropshadowoffset, 2, [4, 4]);
    }
    const x = align === 'left' ? pad : align === 'right' ? c.width - pad : c.width / 2;
    lines.forEach((l, i) => g.fillText(l, x, pad + (i + 0.5) * px * 1.2));
    if (t.texture) gl.deleteTexture(t.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    t.texture = texture(c.width, c.height, c, false);
    [t.w, t.h] = [c.width, c.height];
    return t;
  }

  // ---- particles, see scene_particles.js ----

  const System = makeParticles(SCENE.particles ?? {}, { nums: (v, n, f) => nums(read(v, f), n, f), number, WEMath });
  const systems = new Map();
  const dots = {};
  // Stand-ins for pictures that stay inside Wallpaper Engine itself, by what they are called.
  const KINDS = [
    // The shared leaf pictures, by what kind of leaf each one is.
    ['redmaple', /nature\/leaves[12]$/i],
    ['goldmaple', /nature\/leaves[34]$/i],
    ['redleaf', /nature\/leaves[56]$/i],
    ['greenleaf', /nature\/leaves[78]$/i],
    ['brownleaf', /nature\/leaves/i],
    ['redmaple', /maple|momiji|枫|楓/i],
    ['petal', /petal|blossom|sakura|cherry|flower|rose|樱|櫻|桜|花/i],
    ['leaf', /leaf|leaves|叶|葉/i],
    ['flake', /flake|snow_?\d|snowfall_detail/i],
    ['ember', /ember|fire(?!fl|work)|flame|lava|火/i],
    ['ring', /ring|circle|ripple/i],
    ['paper', /confetti|paper|ribbon/i],
    ['heart', /heart|love|心/i],
    ['bubble', /bubble|泡/i],
    ['feather', /feather|羽/i],
    ['star', /star|twinkle|星/i],
    ['shaft', /shaft|beam|ray/i],
    ['drop', /drop|rain|streak|雨/i],
    ['puff', /smoke|fog|cloud|mist|steam|雾|霧|烟/i],
    ['halo', /halo|glow|dot|dust|mote|snow|spark|firefl|雪/i],
  ];
  function kindOf(def, name) {
    // Its own picture says it best. After that, what the maker called the system.
    for (const label of [def.picture, def.material, name]) {
      const found = label && KINDS.find(([, words]) => words.test(String(label).split('/').slice(-2).join('/')));
      if (found) return found[0];
    }
    return 'halo';
  }
  const fade = (g, from, to) => {
    const f = g.createLinearGradient(-30, -44, 30, 44);
    f.addColorStop(0, from);
    f.addColorStop(1, to);
    return f;
  };
  const veins = (g, lines) => {
    g.strokeStyle = 'rgb(50 20 10 / 0.45)';
    g.lineWidth = 2.5;
    g.beginPath();
    for (const [x0, y0, x1, y1] of lines) { g.moveTo(x0, y0); g.lineTo(x1, y1); }
    g.stroke();
  };
  function leaf(g, from, to) {
    g.fillStyle = fade(g, from, to);
    g.beginPath();
    g.moveTo(0, -56);
    g.bezierCurveTo(38, -26, 36, 22, 0, 46);
    g.bezierCurveTo(-36, 22, -38, -26, 0, -56);
    g.fill();
    veins(g, [[0, -46, 0, 60], ...[-12, 10, 30].flatMap((y) => [[0, y, 18, y - 16], [0, y, -18, y - 16]])]);
  }
  function maple(g, from, to) {
    // Five pointed lobes around the stem, the middle one longest.
    g.fillStyle = fade(g, from, to);
    g.beginPath();
    const lobes = [[-2.35, 40], [-1.2, 50], [0, 60], [1.2, 50], [2.35, 40]];
    g.moveTo(0, 26);
    const at = (a, r) => [Math.sin(a) * r, 8 - Math.cos(a) * r];
    lobes.forEach(([a, r], i) => {
      for (const [turn, part] of [[-0.42, 0.42], [-0.24, 0.72], [-0.13, 0.66], [0, 1], [0.13, 0.66], [0.24, 0.72], [0.42, 0.42]]) g.lineTo(...at(a + turn, r * part));
      if (i < 4) g.lineTo(...at((a + lobes[i + 1][0]) / 2, 15));
    });
    g.fill();
    veins(g, [[0, 8, 0, 60], ...lobes.map(([a, r]) => [0, 8, ...at(a, r * 0.8)])]);
  }
  const shapes = {
    ember(g) {
      const f = g.createRadialGradient(0, 0, 2, 0, 0, 58);
      f.addColorStop(0, '#fffbe0'); f.addColorStop(0.2, '#ffc04a'); f.addColorStop(0.5, 'rgb(255 96 20 / 0.55)'); f.addColorStop(1, 'rgb(180 20 0 / 0)');
      g.fillStyle = f;
      g.fillRect(-64, -64, 128, 128);
    },
    ring(g) {
      g.strokeStyle = 'rgb(255 255 255 / 0.9)';
      g.lineWidth = 4;
      g.shadowColor = '#fff';
      g.shadowBlur = 8;
      g.beginPath(); g.arc(0, 0, 48, 0, 7); g.stroke();
    },
    paper(g) {
      g.fillStyle = '#fff';
      g.beginPath(); g.moveTo(-22, -40); g.lineTo(26, -32); g.lineTo(20, 42); g.lineTo(-28, 34); g.fill();
    },
    petal(g) {
      const f = g.createLinearGradient(0, -52, 0, 54);
      f.addColorStop(0, '#fff3f6'); f.addColorStop(0.55, '#ffc4d6'); f.addColorStop(1, '#f48fb1');
      g.fillStyle = f;
      g.beginPath();
      g.moveTo(0, 54);
      g.bezierCurveTo(-44, 24, -42, -34, -13, -52);
      g.quadraticCurveTo(-4, -48, 0, -36);
      g.quadraticCurveTo(4, -48, 13, -52);
      g.bezierCurveTo(42, -34, 44, 24, 0, 54);
      g.fill();
    },
    leaf: (g) => leaf(g, '#e9a13b', '#b4481e'),
    redleaf: (g) => leaf(g, '#d8604a', '#8e2f28'),
    greenleaf: (g) => leaf(g, '#6f9f45', '#33602b'),
    brownleaf: (g) => leaf(g, '#b98238', '#6d4420'),
    redmaple: (g) => maple(g, '#f0664f', '#a82a2c'),
    goldmaple: (g) => maple(g, '#f2b440', '#b86a1c'),
    flake(g) {
      g.strokeStyle = '#fff';
      g.lineWidth = 5;
      g.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(0, 0); g.lineTo(0, -52);
        g.moveTo(0, -30); g.lineTo(12, -43); g.moveTo(0, -30); g.lineTo(-12, -43);
        g.stroke();
        g.rotate(Math.PI / 3);
      }
    },
    heart(g) {
      g.fillStyle = '#ff6f91';
      g.beginPath();
      g.moveTo(0, 48);
      g.bezierCurveTo(-78, -4, -40, -62, 0, -26);
      g.bezierCurveTo(40, -62, 78, -4, 0, 48);
      g.fill();
    },
    bubble(g) {
      const f = g.createRadialGradient(0, 0, 30, 0, 0, 56);
      f.addColorStop(0, 'rgb(255 255 255 / 0.05)'); f.addColorStop(0.85, 'rgb(255 255 255 / 0.5)'); f.addColorStop(1, 'rgb(255 255 255 / 0)');
      g.fillStyle = f;
      g.beginPath(); g.arc(0, 0, 56, 0, 7); g.fill();
      g.fillStyle = 'rgb(255 255 255 / 0.85)';
      g.beginPath(); g.ellipse(-20, -24, 11, 6, -0.7, 0, 7); g.fill();
    },
    feather(g) {
      g.fillStyle = 'rgb(255 255 255 / 0.92)';
      g.beginPath();
      g.moveTo(0, -58);
      g.bezierCurveTo(26, -30, 20, 20, 2, 40);
      g.bezierCurveTo(-20, 20, -22, -26, 0, -58);
      g.fill();
      g.strokeStyle = 'rgb(180 190 200 / 0.9)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, -52); g.quadraticCurveTo(4, 0, 0, 60); g.stroke();
    },
  };
  function dot(def) {
    if (!def.kind) {
      const name = Object.keys(SCENE.particles).find((n) => SCENE.particles[n] === def);
      Object.defineProperty(def, 'kind', { value: kindOf(def, name) });
      // The real ones are little films of something turning over. One picture has to be turned instead.
      if (/petal|leaf|maple|feather|paper/.test(def.kind)) def.tumble = def.sequencemultiplier ?? 1;
    }
    const { kind } = def;
    if (!dots[kind]) {
      const n = 128;
      if (shapes[kind]) {
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const g = c.getContext('2d');
        g.translate(n / 2, n / 2);
        shapes[kind](g);
        return (dots[kind] = texture(n, n, c, false));
      }
      // Layered smooth noise, so fog and smoke have wisps instead of being round.
      const layers = [4, 8, 16, 32].map((cells) => ({ cells, grid: Array.from({ length: (cells + 1) ** 2 }, Math.random) }));
      const cloud = (x, y) => layers.reduce((sum, { cells, grid }, i) => {
        const gx = (x / n) * cells, gy = (y / n) * cells, ix = Math.floor(gx), iy = Math.floor(gy);
        const fx = WEMath.smoothStep(0, 1, gx - ix), fy = WEMath.smoothStep(0, 1, gy - iy), at = (a, b) => grid[b * (cells + 1) + a];
        return sum + WEMath.mix(WEMath.mix(at(ix, iy), at(ix + 1, iy), fx), WEMath.mix(at(ix, iy + 1), at(ix + 1, iy + 1), fx), fy) * 0.53 / 2 ** i;
      }, 0);
      const px = new Uint8Array(n * n * 4);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n * 2 - 1, d = Math.hypot(u, v);
        let a = Math.max(0, 1 - d) ** 2.4;
        if (kind === 'star') a = Math.max(a * 0.5, Math.max(0, 1 - d) * 0.05 / (0.03 + Math.min(Math.abs(u), Math.abs(v)) * 2.2));
        if (kind === 'shaft') a = Math.exp(-u * u * 14) * Math.max(0, 1 - v * v) ** 1.5 * 0.7;
        if (kind === 'drop') a = Math.exp(-u * u * 90) * Math.max(0, 1 - v * v);
        if (kind === 'puff') a = Math.max(0, 1 - d) ** 0.9 * WEMath.smoothStep(0.25, 0.85, cloud(x, y)) * 0.9;
        px.set([255, 255, 255, clamp01(a) * 255], (y * n + x) * 4);
      }
      dots[kind] = texture(n, n, px, false);
    }
    return dots[kind];
  }

  let sprites = null;
  function drawSprites(system, layer, out) {
    const def = system.def;
    const info = SCENE.textures[def.texture];
    const t = def.texture ? picture(def.texture) : dot(def);
    if (!t || !system.list.length) return;
    if (!sprites) {
      const p = gl.createProgram();
      for (const [type, code] of [
        [gl.VERTEX_SHADER, 'attribute vec2 a; attribute vec2 b; attribute vec4 c; varying vec2 uv; varying vec4 tint; void main() { uv = b; tint = c; gl_Position = vec4(a, 0.0, 1.0); }'],
        [gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 uv; varying vec4 tint; uniform sampler2D t; void main() { vec4 c = texture2D(t, uv) * tint; gl_FragColor = c; }'],
      ]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, code);
        gl.compileShader(s);
        gl.attachShader(p, s);
      }
      ['a', 'b', 'c'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
      gl.linkProgram(p);
      sprites = { p, vao: gl.createVertexArray(), buffer: gl.createBuffer() };
      gl.bindVertexArray(sprites.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, sprites.buffer);
      [[2, 0], [2, 8], [4, 16]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, at); });
    }
    const [ma, mb, mc, md, mx, my] = transform(layer);
    const cells = info?.frames;
    const ratio = info ? (cells ? cells[0][3] / cells[0][2] * (info.h / info.w) : info.h / info.w) : 1;
    const bright = def.bright ?? 1;
    const data = [];
    system.each((x, y, w, h, turn, r, g, b, alpha, frame) => {
      const c = Math.cos(turn), s = Math.sin(turn), [u, v, uw, vh] = cells?.[frame % cells.length] ?? [0, 0, 1, 1];
      const corner = (cx, cy) => {
        const lx = x + (cx * w * c - cy * h * ratio * s) / 2, ly = y + (cx * w * s + cy * h * ratio * c) / 2;
        const sx = ma * lx + mb * ly + mx, sy = mc * lx + md * ly + my;
        data.push(sx / SCENE.width * 2 - 1, 1 - sy / SCENE.height * 2, u + uw * (cx + 1) / 2, v + vh * (1 - cy) / 2, r * bright, g * bright, b * bright, alpha);
      };
      corner(-1, -1); corner(1, -1); corner(1, 1); corner(-1, -1); corner(1, 1); corner(-1, 1);
    });
    if (!data.length) return;
    gl.useProgram(sprites.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.buffer);
    gl.viewport(0, 0, out.w, out.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.bindVertexArray(sprites.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, sprites.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, def.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 8);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(wholeScreen);
  }
  function particles(layer, out) {
    let s = systems.get(layer);
    if (!s) {
      const def = SCENE.particles?.[layer.particle];
      if (!def) return;
      systems.set(layer, (s = new System(def, layer.changes ?? {})));
      s.warm();
    }
    let at = null;
    if (pointer.seen) {
      const [a, b, c, d, x, y] = transform(layer), det = a * d - b * c || 1;
      const dx = pointer.x * SCENE.width - x, dy = (1 - pointer.y) * SCENE.height - y;
      at = [(d * dx - b * dy) / det, (a * dy - c * dx) / det];
    }
    s.step(step, at);
    for (const one of s.all) drawSprites(one, layer, out);
  }
  let step = 0;

  // ---- moving characters: a picture on a mesh, bent by bones ----

  const puppets = new Map();
  let mesh = null;
  const times = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  /** Bones only turn, stretch and move here, so this is all the undoing they need. */
  function undo(m) {
    const [a, b, , , c, d] = m, det = a * d - b * c || 1e-9, x = m[12], y = m[13];
    const o = new Float32Array([d / det, -b / det, 0, 0, -c / det, a / det, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    o[12] = -(o[0] * x + o[4] * y); o[13] = -(o[1] * x + o[5] * y);
    return o;
  }
  function pose([x, y, z, , , a, sx, sy, sz]) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c * sx, s * sx, 0, 0, -s * sy, c * sy, 0, 0, 0, 0, sz, 0, x, y, z, 1]);
  }
  function bend(layer, source) {
    let q = puppets.get(layer);
    if (!q) {
      puppets.set(layer, (q = { data: null }));
      loading++;
      fetch(layer.puppet).then((r) => r.json()).then((d) => {
        const world = [];
        d.bones.forEach((b, i) => { world[i] = b.parent >= 0 && b.parent < i ? times(world[b.parent], b.at) : Float32Array.from(b.at); });
        q.rest = world.map(undo);
        q.out = new Float32Array((d.places.length / 3) * 4);
        q.data = d;
      }).catch(() => {}).finally(() => { loading--; });
    }
    const d = q.data;
    if (!d) return null;
    const chosen = (layer.animations ?? []).find((a) => shown(a.visible));
    const move = d.animations.find((a) => a.id === chosen?.animation) ?? d.animations[0];
    const frames = move?.tracks[0]?.length ?? 0;
    let f = 0;
    if (frames > 1) {
      const last = frames - 1;
      f = time * move.fps * number(chosen?.rate, 1);
      if (move.mode === 'mirror') { f %= last * 2; if (f > last) f = last * 2 - f; } else if (move.mode === 'single') f = Math.min(f, last); else f %= last;
    }
    const i0 = Math.floor(f), part = f - i0, world = [];
    d.bones.forEach((b, i) => {
      const t = move?.tracks[i];
      let local = b.at;
      if (t?.length) {
        const a = t[Math.min(i0, t.length - 1)], z = t[Math.min(i0 + 1, t.length - 1)];
        local = pose(a.map((v, k) => {
          let to = z[k];
          // Turn the short way round.
          if (k === 5) to = v + Math.atan2(Math.sin(to - v), Math.cos(to - v));
          return v + (to - v) * part;
        }));
      }
      world[i] = b.parent >= 0 && b.parent < i ? times(world[b.parent], local) : local;
    });
    const skin = world.map((w, i) => times(w, q.rest[i]));
    const [w, h] = layerSize(layer);
    for (let v = 0; v < d.places.length / 3; v++) {
      const x = d.places[v * 3], y = d.places[v * 3 + 1];
      let ox = 0, oy = 0, total = 0;
      for (let k = 0; k < 4; k++) {
        const weight = d.weights[v * 4 + k], m = skin[d.links[v * 4 + k]];
        if (!weight || !m) continue;
        total += weight;
        ox += weight * (m[0] * x + m[4] * y + m[12]);
        oy += weight * (m[1] * x + m[5] * y + m[13]);
      }
      if (total) { ox /= total; oy /= total; } else { ox = x; oy = y; }
      q.out.set([(ox / w) * 2, (-oy / h) * 2, d.uvs[v * 2], d.uvs[v * 2 + 1]], v * 4);
    }
    if (!mesh) {
      const p = gl.createProgram();
      for (const [type, code] of [
        [gl.VERTEX_SHADER, 'attribute vec4 v; varying vec2 uv; void main() { uv = v.zw; gl_Position = vec4(v.xy, 0.0, 1.0); }'],
        [gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 uv; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, uv); }'],
      ]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, code);
        gl.compileShader(s);
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'v');
      gl.linkProgram(p);
      mesh = { p };
    }
    if (!q.vao) {
      q.vao = gl.createVertexArray();
      gl.bindVertexArray(q.vao);
      q.buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, q.buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(d.corners), gl.STATIC_DRAW);
    }
    const out = borrow(...bufferSize(layer));
    gl.useProgram(mesh.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.buffer);
    gl.viewport(0, 0, out.w, out.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.bindVertexArray(q.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, q.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, q.out, gl.STREAM_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, d.corners.length, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(wholeScreen);
    return out;
  }

  // ---- sound: off unless the user turns it on ----

  let loudness = 0;
  const players = new Map();
  function sounds(quiet) {
    for (const layer of SCENE.layers) {
      if (!layer.sounds?.length) continue;
      let q = players.get(layer);
      const on = !quiet && loudness > 0 && visible(layer);
      if (!q) {
        if (!on) continue;
        players.set(layer, (q = { audio: new Audio(), at: -1 }));
        const next = () => {
          const n = layer.sounds.length;
          q.at = layer.playback === 'random' && n > 1 ? (q.at + 1 + Math.floor(Math.random() * (n - 1))) % n : (q.at + 1) % n;
          q.audio.src = layer.sounds[q.at];
        };
        q.audio.loop = layer.sounds.length === 1 && layer.playback !== 'single';
        q.audio.onended = () => { if (layer.playback !== 'single') { next(); q.audio.play().catch(() => {}); } };
        next();
      }
      q.audio.volume = clamp01(loudness * number(layer.volume, 1));
      if (on && q.audio.paused && !q.audio.ended) q.audio.play().catch(() => {});
      if (!on && !q.audio.paused) q.audio.pause();
    }
  }
  window.wallpaperSound = (level) => { loudness = level; sounds(false); };
  window.wallpaperPointer = (x, y) => {
    // The scene fills the window and is cut at the sides, so undo that.
    const k = Math.max(innerWidth / SCENE.width, innerHeight / SCENE.height);
    pointer.toX = 0.5 + ((x - 0.5) * innerWidth) / (SCENE.width * k);
    pointer.toY = 0.5 + ((y - 0.5) * innerHeight) / (SCENE.height * k);
    pointer.seen = true;
  };

  // ---- layers ----

  /** The picture so far, for effects that look at what is behind them. */
  let behind = null;
  const byId = new Map(SCENE.layers.map((l) => [l.id, l]));

  function bufferSize(layer) {
    const [w, h] = layerSize(layer), [sx, sy] = vector(layer.scale, 3, [1, 1, 1]);
    const k = canvas.width / SCENE.width;
    const fit = (size, scale) => Math.min(2048, Math.max(4, Math.ceil((size * Math.max(Math.abs(scale), 0.05) * k) / 16) * 16));
    return layer.fullscreen ? [canvas.width, canvas.height] : [fit(w, sx), fit(h, sy)];
  }
  function layerSize(layer) {
    if (layer.words) { const t = words(layer); return [t.w, t.h]; }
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
      const programs = programsFor(e);
      if (programs) {
        const done = runEffect(e, programs, now, w, h, layer.fullscreen ? [SCENE.width, SCENE.height] : layerSize(layer), layer, depth);
        if (done.held) {
          if (held) giveBack(held);
          held = done.held;
          now = done.texture;
        }
        continue;
      }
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
    return as(layer, () => drawOwned(layer, depth));
  }
  function drawOwned(layer, depth) {
    let source = layer.solid ? white : layer.words ? words(layer).texture : picture(layer.texture);
    let made = null;
    if (layer.compose) {
      if (!behind) return null;
      const [w, h] = layerSize(layer), [a, b, c, d, x, y] = transform(layer);
      made = borrow(...bufferSize(layer));
      pass('under', made, [behind], { forward: [a * w, b * h, c * w, d * h], offset: [x, y], view: [SCENE.width, SCENE.height] });
    } else if (!source) return null;
    const cells = SCENE.textures[layer.texture]?.frames;
    if (cells && source) {
      let t = time % (cells.reduce((n, c) => n + c[4], 0) || 1), i = 0;
      while (i < cells.length - 1 && t > cells[i][4]) t -= cells[i++][4];
      made = borrow(...bufferSize(layer));
      pass('frame', made, [source], { cell: cells[i].slice(0, 4) });
    }
    if (layer.puppet && source) made = bend(layer, source);
    const [w, h] = layerSize(layer);
    const done = withEffects(layer, made?.texture ?? source, w / h, depth);
    if (!made) return done;
    if (!done.held) return { texture: made.texture, held: made };
    giveBack(made);
    return done;
  }

  /** Where a layer sits, with its parents and its depth applied: turn and scale, then move. */
  function transform(layer, depth = 0) {
    const [[x, y], [sx, sy], [, , a]] = as(layer, () => [vector(layer.origin, 3, [0, 0, 0]), vector(layer.scale, 3, [1, 1, 1]), vector(layer.angles, 3, [0, 0, 0])]);
    const c = Math.cos(a), s = Math.sin(a);
    const own = [c * sx, -s * sy, s * sx, c * sy, x, y];
    const parent = byId.get(layer.parent);
    if (!parent || depth > 16) {
      // What hangs on a layer moves along with it.
      if (!layer.fullscreen) parallax(layer, x, y).forEach((by, i) => (own[4 + i] += by));
      return own;
    }
    const p = transform(parent, depth + 1);
    return [
      p[0] * own[0] + p[1] * own[2], p[0] * own[1] + p[1] * own[3],
      p[2] * own[0] + p[3] * own[2], p[2] * own[1] + p[3] * own[3],
      p[0] * x + p[1] * y + p[4], p[2] * x + p[3] * y + p[5],
    ];
  }
  const visible = (layer, depth = 0) => as(layer, () => shown(layer.visible)) && (depth > 16 || !byId.has(layer.parent) || visible(byId.get(layer.parent), depth + 1));

  function render() {
    frameNumber++;
    // Some scripts on one layer decide what the others show, so all of those go first.
    for (const layer of SCENE.layers) if (layer.visible?.script) as(layer, () => read(layer.visible, true));
    let picture = borrow(canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, picture.buffer);
    gl.clearColor(...vector(SCENE.clear, 3, [0, 0, 0]), 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const layer of SCENE.layers) {
      if (!(layer.texture || layer.solid || layer.fullscreen || layer.words || layer.compose || layer.particle) || !visible(layer)) continue;
      owner = layer;
      behind = picture.texture;
      if (layer.particle) { particles(layer, picture); continue; }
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
          color: [...(layer.words ? [1, 1, 1] : vector(layer.color, 3, [1, 1, 1])).map((v) => v * bright), alpha],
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
    step = last ? Math.min(0.1, Math.max(0, (t - last) / 1000)) : 0;
    time += step;
    engine.frametime = step;
    movePointer(step);
    sounds(false);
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
    setPaused(paused) { sounds(paused); },
    applyUserProperties(all) {
      const changed = {};
      for (const [name, p] of Object.entries(all ?? {})) if (p && 'value' in p) changed[name] = settings[name] = p.value;
      engine.userProperties = settings;
      tellScripts(changed);
    },
  };
  white = texture(1, 1, new Uint8Array([255, 255, 255, 255]));
  plainNoise = noise(false);
  normalNoise = noise(true);
  fit();
  requestAnimationFrame(loop);
})();
