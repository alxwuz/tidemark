// Particle systems: fireflies, rain, snow, fireworks, birds and so on.
const makeParticles = (defs, { nums, number, WEMath }) => {
  const vec = (v, fallback) => nums(v, 3, fallback);
  const between = (a, b) => a + (b - a) * Math.random();
  const between3 = (a, b) => [between(a[0], b[0]), between(a[1], b[1]), between(a[2], b[2])];
  const wrap = (x) => x - Math.floor(x);

  // Smooth random directions over space, for drifting.
  const seeds = Float32Array.from({ length: 4096 }, () => Math.random() * 2 - 1);
  const seed = (x, y) => seeds[((x * 73) ^ (y * 151)) & 4095];
  function drift(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = WEMath.smoothStep(0, 1, x - ix), fy = WEMath.smoothStep(0, 1, y - iy);
    return WEMath.mix(WEMath.mix(seed(ix, iy), seed(ix + 1, iy), fx), WEMath.mix(seed(ix, iy + 1), seed(ix + 1, iy + 1), fx), fy);
  }

  class System {
    constructor(def, changes = {}, depth = 0) {
      this.def = def;
      this.changes = changes;
      this.list = [];
      this.owed = (def.emitter ?? []).map(() => 0);
      this.age = 0;
      this.op = {};
      for (const o of def.operator ?? []) (this.op[o.name] ??= []).push(o);
      this.trail = (def.renderer ?? []).find((r) => /trail/.test(r.name ?? ''));
      this.children = depth > 3 ? [] : (def.children ?? []).flatMap((c) => {
        const child = defs[c.name];
        return child ? [{ when: c.type ?? 'static', most: c.maxcount, origin: vec(c.origin, [0, 0, 0]), system: new System(child, changes, depth + 1) }] : [];
      });
      this.most = Math.min(3000, Math.max(1, Math.ceil((def.maxcount ?? 100) * (depth ? 6 : number(changes.count, 1)))));
    }

    /** Some start as if they had been running for a while. */
    warm() {
      const time = Math.min(this.def.starttime ?? 0, 20);
      for (let t = 0; t < time; t += 0.1) this.step(0.1, null);
    }

    spawn(e, at) {
      if (this.list.length >= this.most) return;
      const c = this.changes;
      const p = { t: 0, life: 1, x: 0, y: 0, vx: 0, vy: 0, size: 20, alpha: 1, r: 1, g: 1, b: 1, turn: 0, spin: 0, tiltX: 0, tiltY: 0, tipX: 0, tipY: 0, k: Math.random(), owed: [] };
      const origin = vec(e.origin, [0, 0, 0]), way = vec(e.directions, [1, 1, 0]);
      let dir;
      if (e.name === 'boxrandom') {
        const far = vec(e.distancemax, [256, 256, 0]), near = vec(e.distancemin, [0, 0, 0]);
        const side = (i) => (Math.random() < 0.5 ? -1 : 1) * between(near[i], far[i]);
        dir = [side(0), side(1)];
        p.x = dir[0] * way[0];
        p.y = dir[1] * way[1];
      } else {
        const a = Math.random() * Math.PI * 2;
        const near = Number(nums(e.distancemin, 1, [0])[0]), far = Number(nums(e.distancemax, 1, [256])[0]);
        // The square root spreads them evenly over the disc.
        const r = near + (far - near) * Math.sqrt(Math.random());
        dir = [Math.cos(a), Math.sin(a)];
        p.x = dir[0] * way[0] * r;
        p.y = dir[1] * way[1] * r;
      }
      const long = Math.hypot(...dir) || 1;
      const speed = between(e.speedmin ?? 0, e.speedmax ?? 0);
      p.vx = (dir[0] / long) * way[0] * speed;
      p.vy = (dir[1] / long) * way[1] * speed;
      // Systems with depth: those further back look smaller.
      if (this.def.flags & 4) {
        const far = Math.max(...nums(e.distancemax, 3, [256, 256, 256]).map(Number));
        p.near = 1000 / (1000 + far * (1 + (Math.random() * 2 - 1) * Math.min(1, Math.abs(way[2]) || 0)));
      }
      p.x += origin[0] + at[0];
      p.y += origin[1] + at[1];

      for (const i of this.def.initializer ?? []) {
        const part = Math.random() ** (i.exponent ?? 1);
        const one = (a, b) => a + (b - a) * part;
        if (i.name === 'lifetimerandom') p.life = one(i.min ?? 0, i.max ?? 1);
        else if (i.name === 'sizerandom') p.size = one(i.min ?? 0, i.max ?? 20);
        else if (i.name === 'alpharandom') p.alpha = one(i.min ?? 0.05, i.max ?? 1);
        else if (i.name === 'velocityrandom') {
          const v = between3(vec(i.min, [-32, -32, 0]), vec(i.max, [32, 32, 0]));
          p.vx += v[0]; p.vy += v[1];
        } else if (i.name === 'turbulentvelocityrandom') {
          const a = Math.atan2(vec(i.forward, [0, 1, 0])[1], vec(i.forward, [0, 1, 0])[0]) + (Math.random() - 0.5) * 2 * (i.scale ?? 1) + (i.offset ?? 0);
          const v = one(i.speedmin ?? 100, i.speedmax ?? 250);
          p.vx += Math.cos(a) * v; p.vy += Math.sin(a) * v;
        } else if (i.name === 'colorrandom') {
          const a = vec(i.min, [0, 0, 0]), b = vec(i.max, [255, 255, 255]);
          [p.r, p.g, p.b] = [0, 1, 2].map((n) => one(a[n], b[n]) / 255);
        } else if (i.name === 'rotationrandom') [p.tiltX, p.tiltY, p.turn] = between3(vec(i.min, [0, 0, 0]), vec(i.max, [0, 0, Math.PI * 2]));
        else if (i.name === 'angularvelocityrandom') [p.tipX, p.tipY, p.spin] = between3(vec(i.min, [0, 0, -5]), vec(i.max, [0, 0, 5]));
        else if (i.name === 'positionoffsetrandom') { p.x += (Math.random() * 2 - 1) * (i.distance ?? 0); p.y += (Math.random() * 2 - 1) * (i.distance ?? 0); }
      }
      p.life = Math.max(0.02, p.life * number(c.lifetime, 1));
      p.size *= number(c.size, 1);
      p.alpha *= number(c.alpha, 1);
      const speedup = number(c.speed, 1);
      p.vx *= speedup; p.vy *= speedup;
      if (c.colorn !== undefined) [p.r, p.g, p.b] = nums(c.colorn, 3, [1, 1, 1]);
      else if (c.color !== undefined) [p.r, p.g, p.b] = nums(c.color, 3, [255, 255, 255]).map((v) => v / 255);
      this.list.push(p);
    }

    /** Emits for `dt` seconds at a place. `owed` keeps the fractions between frames. */
    emit(dt, at, owed, age) {
      (this.def.emitter ?? []).forEach((e, i) => {
        if (age === 0) for (let n = e.instantaneous ?? 0; n > 0; n--) this.spawn(e, at);
        if (e.duration && age > e.duration) return;
        owed[i] = (owed[i] ?? 0) + dt * (e.rate ?? 5) * number(this.changes.rate, 1);
        for (; owed[i] >= 1; owed[i]--) this.spawn(e, at);
      });
    }

    /** `pointer` is the mouse in this system's own space, or null. */
    step(dt, pointer, emits = true) {
      if (emits) this.emit(dt, [0, 0], this.owed, this.age);
      for (const c of this.children) if (c.when === 'static' && emits) c.system.emit(dt, c.origin, c.system.owed, this.age);
      this.age += dt;

      const { movement, angularmovement, turbulence, controlpointattract, vortex } = this.op;
      const alive = [];
      for (const p of this.list) {
        if (p.t === 0) for (const c of this.children) if (c.when === 'eventspawn') c.system.emit(0, [p.x, p.y], [], 0);
        p.t += dt;
        if (p.t >= p.life) {
          for (const c of this.children) if (c.when === 'eventdeath') c.system.emit(0, [p.x, p.y], [], 0);
          continue;
        }
        for (const m of movement ?? []) {
          const g = vec(m.gravity, [0, 0, 0]);
          p.vx += g[0] * dt; p.vy += g[1] * dt;
          if (m.drag) { const k = Math.exp(-m.drag * dt); p.vx *= k; p.vy *= k; }
        }
        for (const m of turbulence ?? []) {
          const s = (m.scale ?? 0.01) * 0.6, w = this.age * (m.timescale ?? 1) * 0.35, v = WEMath.mix(m.speedmin ?? 500, m.speedmax ?? 1000, p.k);
          p.vx += drift(p.x * s + w, p.y * s) * v * dt * 3;
          p.vy += drift(p.x * s + 91, p.y * s - w) * v * dt * 3;
        }
        for (const m of vortex ?? []) {
          const dx = p.x, dy = p.y, d = Math.hypot(dx, dy) || 1;
          const v = WEMath.mix(m.speedinner ?? 2500, m.speedouter ?? 0, WEMath.smoothStep(m.distanceinner ?? 500, m.distanceouter ?? 650, d));
          p.vx += (-dy / d) * v * dt; p.vy += (dx / d) * v * dt;
        }
        for (const m of controlpointattract ?? []) {
          const point = this.def.controlpoint?.find((q) => q.id === m.controlpoint);
          const at = point?.flags & 1 ? pointer : vec(point?.offset, [0, 0, 0]);
          if (!at) continue;
          const dx = at[0] - p.x, dy = at[1] - p.y, d = Math.hypot(dx, dy) || 1;
          if (d < (m.threshold ?? 512)) { p.vx += (dx / d) * (m.scale ?? 512) * dt; p.vy += (dy / d) * (m.scale ?? 512) * dt; }
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        for (const m of angularmovement ?? []) p.spin += vec(m.force, [0, 0, 0])[2] * dt - p.spin * Math.min(1, (m.drag ?? 0) * dt);
        p.turn += p.spin * dt;
        p.tiltX += p.tipX * dt;
        p.tiltY += p.tipY * dt;
        for (const [n, c] of this.children.entries()) if (c.when === 'eventfollow') c.system.emit(dt, [p.x, p.y], (p.owed[n] ??= []), p.t - dt || 1e-6);
        alive.push(p);
      }
      this.list = alive;
      for (const c of this.children) c.system.step(dt, pointer, false);
    }

    /** Calls `draw` with each particle as it looks now. */
    each(draw) {
      const o = this.op;
      const frames = this.def.frames ?? 1;
      const wave = (m, p, n) => Math.sin(p.t * WEMath.mix(m.frequencymin ?? 0, m.frequencymax ?? 10, wrap(p.k * (7 + n))) * Math.PI * 2 + WEMath.mix(m.phasemin ?? 0, m.phasemax ?? Math.PI * 2, wrap(p.k * (13 + n))));
      const ramp = (m, part) => WEMath.mix(m.startvalue ?? 1, m.endvalue ?? 0, clamp((part - (m.starttime ?? 0)) / Math.max(1e-4, (m.endtime ?? 1) - (m.starttime ?? 0))));
      const clamp = (x) => Math.min(1, Math.max(0, x));
      for (const p of this.list) {
        const part = p.t / p.life;
        let { x, y, size, alpha, r, g, b } = p;
        for (const m of o.alphafade ?? []) {
          const [i, u] = [m.fadeintime ?? 0.5, m.fadeouttime ?? 0.5];
          if (part < i) alpha *= part / i;
          else if (part > u) alpha *= 1 - (part - u) / Math.max(1e-4, 1 - u);
        }
        for (const m of o.alphachange ?? []) alpha *= ramp(m, part);
        for (const m of o.sizechange ?? []) size *= ramp(m, part);
        for (const m of o.colorchange ?? []) {
          const t = clamp((part - (m.starttime ?? 0)) / Math.max(1e-4, (m.endtime ?? 1) - (m.starttime ?? 0)));
          const from = vec(m.startvalue, [1, 1, 1]), to = vec(m.endvalue, [1, 1, 1]);
          r *= WEMath.mix(from[0], to[0], t); g *= WEMath.mix(from[1], to[1], t); b *= WEMath.mix(from[2], to[2], t);
        }
        for (const m of o.oscillatealpha ?? []) alpha *= WEMath.mix(m.scalemin ?? 0, m.scalemax ?? 1, wave(m, p, 1) * 0.5 + 0.5);
        for (const m of o.oscillatesize ?? []) size *= WEMath.mix(m.scalemin ?? 0.8, m.scalemax ?? 1.2, wave(m, p, 2) * 0.5 + 0.5);
        for (const m of o.oscillateposition ?? []) {
          const far = WEMath.mix(m.scalemin ?? 0, m.scalemax ?? 1, p.k), mask = vec(m.mask, [1, 1, 0]);
          x += wave(m, p, 3) * far * mask[0]; y += wave(m, p, 4) * far * mask[1];
        }
        size *= p.near ?? 1;
        // Leaning away from the viewer makes it look narrower, as a falling petal does.
        let wide = size * Math.max(0.08, Math.abs(Math.cos(p.tiltY))), tall = size * Math.max(0.08, Math.abs(Math.cos(p.tiltX + (this.def.tumble ? (part * this.def.tumble + p.k) * Math.PI * 2 : 0)))), turn = p.turn;
        if (this.trail) {
          const v = Math.hypot(p.vx, p.vy);
          tall = Math.max(size, Math.min(v * (this.trail.length ?? 0.05), (this.trail.maxlength ?? 10) * size));
          turn = Math.atan2(p.vy, p.vx) - Math.PI / 2;
        }
        const frame = frames < 2 ? 0 : this.def.animationmode === 'randomframe' ? Math.floor(p.k * frames)
          : Math.min(frames - 1, Math.floor((this.def.animationmode === 'once' ? part : wrap(part * (this.def.sequencemultiplier ?? 1))) * frames));
        if (alpha > 0.002 && size > 0.05) draw(x, y, wide, tall, turn, r, g, b, Math.min(1, alpha), frame);
      }
    }

    get all() {
      return [this, ...this.children.flatMap((c) => c.system.all)];
    }
  }
  return System;
};
