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

  // Silent unless the user turns wallpaper sound on.
  let loudness = 0;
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
    for (const m of media) { m.muted = level === 0; if (!window.wallpaperSound) m.volume = level; }
    window.wallpaperSound?.(level);
  };

  // The frame does not take the mouse itself, so Tidemark tells it where it is.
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
