// The small part of Wallpaper Engine's web API that wallpapers rely on.
(() => {
  const properties = __PROPERTIES__ || {};
  let paused = false, waiting = new Map(), count = 0;

  // Tidemark sends each frame, at the rate the user chose, and stops sending to
  // pause. It cannot be left to the browser: WebKit can take this frame for
  // off-screen and slow it to a crawl.
  window.requestAnimationFrame = (fn) => { waiting.set(++count, fn); return count; };
  window.cancelAnimationFrame = (id) => { waiting.delete(id); };
  const frame = () => {
    const now = performance.now(), due = waiting;
    waiting = new Map();
    for (const [id, fn] of due) {
      due.delete(id);
      try { fn(now); } catch (e) { console.error(e); }
    }
    // The next frame is sent only after this, so slow ones cannot pile up.
    parent.postMessage({ from: 'tidemark-wallpaper' }, '*');
  };

  // The sandbox has no storage of its own, and asking for it is an error. This
  // one is kept by Tidemark for each wallpaper, and handed back as the frame's name.
  const saved = {};
  try { Object.assign(saved, JSON.parse(window.name || '{}')); } catch { /* starts empty */ }
  const storage = (data, changed) => {
    const own = {
      getItem: (k) => (Object.hasOwn(data, k) ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); changed(); },
      removeItem: (k) => { delete data[k]; changed(); },
      clear: () => { for (const k of Object.keys(data)) delete data[k]; changed(); },
      key: (i) => Object.keys(data)[i] ?? null,
    };
    return new Proxy({}, {
      get: (_, k) => (Object.hasOwn(own, k) ? own[k] : k === 'length' ? Object.keys(data).length : Object.hasOwn(data, k) ? data[k] : undefined),
      set: (_, k, v) => { own.setItem(k, v); return true; },
      deleteProperty: (_, k) => { own.removeItem(k); return true; },
      has: (_, k) => Object.hasOwn(own, k) || Object.hasOwn(data, k),
      ownKeys: () => Object.keys(data),
      getOwnPropertyDescriptor: (_, k) => (Object.hasOwn(data, k) ? { value: data[k], writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  let saving = 0;
  const keep = () => { clearTimeout(saving); saving = setTimeout(() => parent.postMessage({ from: 'tidemark-wallpaper', store: { ...saved } }, '*'), 50); };
  for (const [name, value] of [['localStorage', storage(saved, keep)], ['sessionStorage', storage({}, () => {})]]) {
    try { window[name].length; } catch { Object.defineProperty(window, name, { value, configurable: true }); }
  }
  try { document.cookie; } catch { Object.defineProperty(document, 'cookie', { get: () => '', set() {}, configurable: true }); }

  // Silent unless the user turns wallpaper sound on.
  let loudness = 0;
  const gains = new Set();
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Real = window[name];
    if (!Real) continue;
    window[name] = class extends Real {
      constructor(...args) {
        super(...args);
        // Everything it plays goes through one volume knob.
        const knob = this.createGain();
        knob.gain.value = loudness;
        knob.connect(super.destination);
        Object.defineProperty(this, 'destination', { value: knob });
        gains.add(knob);
      }
    };
  }
  const media = new Set();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    media.add(this);
    this.muted = loudness === 0;
    return play.call(this);
  };
  const sound = (level) => {
    if (level === loudness) return;
    loudness = level;
    for (const g of gains) g.gain.value = level;
    for (const m of media) { m.muted = level === 0; if (!window.wallpaperSound) m.volume = level; }
    window.wallpaperSound?.(level);
  };

  // While the user is on the wallpaper, Tidemark does not see the mouse or keys.
  // It needs to know they are there, and to get its own shortcuts.
  let seen = 0;
  const here = () => {
    if (performance.now() - seen < 200) return;
    seen = performance.now();
    parent.postMessage({ from: 'tidemark-wallpaper', here: true }, '*');
  };
  for (const kind of ['pointermove', 'pointerdown', 'wheel']) addEventListener(kind, (e) => e.isTrusted && here(), { capture: true, passive: true });
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
    const { key, code } = e;
    // After the wallpaper's own handlers, which come first.
    setTimeout(() => e.defaultPrevented || parent.postMessage({ from: 'tidemark-wallpaper', press: { key, code } }, '*'));
  });

  // When the frame does not take the mouse itself, Tidemark tells it where it is.
  const mouse = (x, y) => {
    window.wallpaperPointer?.(x, y);
    const at = { clientX: x * innerWidth, clientY: y * innerHeight, bubbles: true };
    (document.elementFromPoint(at.clientX, at.clientY) ?? document).dispatchEvent(new MouseEvent('mousemove', at));
  };

  // Visualisers get silence, since Tidemark does not record system sound.
  window.wallpaperRegisterAudioListener = (fn) => { setInterval(() => paused || fn(new Array(128).fill(0)), 100); };
  window.wallpaperRequestRandomFileForProperty = () => {};
  for (const name of ['Status', 'Properties', 'Thumbnail', 'Playback', 'Timeline']) {
    window[`wallpaperRegisterMedia${name}Listener`] = () => {};
  }

  const tell = (name, value) => { try { window.wallpaperPropertyListener?.[name]?.(value); } catch (e) { console.error(e); } };
  let fps = 60;
  addEventListener('load', () => {
    tell('applyGeneralProperties', { fps });
    tell('applyUserProperties', properties);
  });
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.to !== 'tidemark-wallpaper') return;
    if (e.data.mouse) return mouse(...e.data.mouse);
    if (e.data.frame) return frame();
    if (e.data.options) {
      // Only what the user changed, on top of the wallpaper's own values.
      const changed = {};
      for (const [name, value] of Object.entries(e.data.options)) {
        if (properties[name]) changed[name] = { ...properties[name], value };
      }
      for (const name of e.data.back ?? []) if (properties[name]) changed[name] = properties[name];
      return tell('applyUserProperties', changed);
    }
    if (e.data.sound !== undefined) return sound(e.data.sound);
    if (e.data.fps !== fps) { fps = e.data.fps; tell('applyGeneralProperties', { fps }); }
    if (e.data.paused !== paused) {
      paused = e.data.paused;
      tell('setPaused', paused);
      document.querySelectorAll('video').forEach((v) => (paused ? v.pause() : v.play().catch(() => {})));
    }
  });
})();
