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

  // Backgrounds are silent.
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { this.muted = true; return play.call(this); };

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
    if (e.data.frame) return frame();
    if (e.data.fps !== fps) { fps = e.data.fps; tell('applyGeneralProperties', { fps }); }
    if (e.data.paused !== paused) {
      paused = e.data.paused;
      tell('setPaused', paused);
      document.querySelectorAll('video').forEach((v) => (paused ? v.pause() : v.play().catch(() => {})));
    }
  });
})();
