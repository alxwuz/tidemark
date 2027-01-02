<script lang="ts">
  import { untrack } from 'svelte';
  import type { Background } from '../lib/backgrounds';
  import { Pacer } from '../lib/renderer';
  import { store } from '../lib/store.svelte';

  /** `live` is the one on screen, not a preview, so only it makes sound. */
  let { bg, live = true }: { bg: Extract<Background, { id: number }>; live?: boolean } = $props();

  let frame = $state<HTMLIFrameElement>();
  let settled = $state(false);

  // "<folder>/<page>": the folder is private to the app, the page is not.
  const page = $derived(bg.file.split('/').slice(1).map(encodeURIComponent).join('/'));
  // With reduced motion it gets a moment to draw itself, then holds still.
  const still = $derived(store.calm && settled);
  const sound = $derived(live && store.settings.wallpaper_sound && !still ? store.settings.wallpaper_volume ** 2 : 0);
  // Out of sight, nothing is drawn. But a wallpaper that hears it is paused
  // also stops its sound, so one with sound on is not told.
  const halted = $derived(!store.visible || still);
  const paused = $derived(halted && sound === 0);

  const clickable = $derived(live && bg.clicks && store.settings.wallpaper_clicks);

  // What the wallpaper saved for itself last time. Read once: a new name would not reach the page.
  const shelf = `wallpaper:${untrack(() => bg.id)}`;
  const saved = localStorage.getItem(shelf) ?? '';
  const MOST_SAVED = 500_000;
  const PASSED_ON = ['Space', 'KeyS', 'KeyR', 'KeyF', 'Escape'];

  function send(message: object) {
    frame?.contentWindow?.postMessage({ to: 'tidemark-wallpaper', ...message }, '*');
  }
  const tell = () => send({ paused, fps: store.settings.fps_cap || 60 });
  $effect(tell);

  const options = $derived(JSON.stringify(store.settings.options[bg.key] ?? {}));
  let sent: Record<string, unknown> = {};
  /** Sends what changed, and the wallpaper's own value for what was reset. */
  function tellOptions() {
    const now = JSON.parse(options);
    const back = Object.keys(sent).filter((k) => !(k in now));
    if (Object.keys(now).length || back.length) send({ options: now, back });
    sent = now;
  }
  $effect(tellOptions);

  const tellSound = () => send({ sound });
  $effect(tellSound);

  /** The frame ignores the mouse so the app keeps it, and passes it on instead. */
  let moved = false;
  function point(e: PointerEvent) {
    if (halted || moved) return;
    moved = true;
    requestAnimationFrame(() => {
      moved = false;
      send({ mouse: [e.clientX / innerWidth, e.clientY / innerHeight] });
    });
  }

  // Set while a frame is being drawn. Old enough means the page was reloaded.
  let sentAt = 0;
  function onmessage(e: MessageEvent) {
    if (e.source !== frame?.contentWindow || e.data?.from !== 'tidemark-wallpaper') return;
    const { store: kept, here, press } = e.data;
    if (kept) {
      const text = JSON.stringify(kept);
      if (text.length < MOST_SAVED) localStorage.setItem(shelf, text);
    } else if (here) {
      if (clickable) window.dispatchEvent(new Event('tidemark-awake'));
    } else if (press) {
      // Only the app's own keys, and only while the user can be in there.
      if (clickable && PASSED_ON.includes(press.code)) window.dispatchEvent(new KeyboardEvent('keydown', { key: String(press.key), code: press.code }));
    } else sentAt = 0;
  }

  // The wallpaper draws only when told to, see wallpaper_bridge.js.
  $effect(() => {
    if (halted) return;
    const pacer = new Pacer();
    let id = 0;
    const loop = (now: number) => {
      id = requestAnimationFrame(loop);
      if ((sentAt && now - sentAt < 2000) || !pacer.due(now, store.settings.fps_cap)) return;
      sentAt = now;
      send({ frame: true });
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  });

  function loaded() {
    sent = {};
    tell();
    tellOptions();
    tellSound();
    setTimeout(() => (settled = true), 2000);
  }
</script>

<svelte:window {onmessage} onpointermove={point} />

<!-- Sandboxed: a downloaded wallpaper can draw, but not reach the app or its files. -->
<iframe bind:this={frame} class={{ clickable }} name={saved} src="{store.server.web}/{bg.id}/{page}" title="" sandbox="allow-scripts" allow="autoplay" tabindex="-1" onload={loaded}></iframe>

<style>
  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: #000;
    pointer-events: none;
  }

  .clickable {
    pointer-events: auto;
  }
</style>
