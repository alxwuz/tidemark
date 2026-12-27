<script lang="ts">
  import type { Background } from '../lib/backgrounds';
  import { Pacer } from '../lib/renderer';
  import { store } from '../lib/store.svelte';

  let { bg }: { bg: Extract<Background, { id: number }> } = $props();

  let frame = $state<HTMLIFrameElement>();
  let settled = $state(false);

  // "<folder>/<page>": the folder is private to the app, the page is not.
  const page = $derived(bg.file.split('/').slice(1).map(encodeURIComponent).join('/'));
  // With reduced motion it gets a moment to draw itself, then holds still.
  const paused = $derived(!store.visible || (store.calm && settled));

  function send(message: object) {
    frame?.contentWindow?.postMessage({ to: 'tidemark-wallpaper', ...message }, '*');
  }
  const tell = () => send({ paused, fps: store.settings.fps_cap || 60 });
  $effect(tell);

  // Set while a frame is being drawn. Old enough means the page was reloaded.
  let sentAt = 0;
  function onmessage(e: MessageEvent) {
    if (e.source === frame?.contentWindow && e.data?.from === 'tidemark-wallpaper') sentAt = 0;
  }

  // The wallpaper draws only when told to, see wallpaper_bridge.js.
  $effect(() => {
    if (paused) return;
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
    tell();
    setTimeout(() => (settled = true), 2000);
  }
</script>

<svelte:window {onmessage} />

<!-- Sandboxed: a downloaded wallpaper can draw, but not reach the app or its files. -->
<iframe bind:this={frame} src="{store.server.web}/{bg.id}/{page}" title="" sandbox="allow-scripts" tabindex="-1" onload={loaded}></iframe>

<style>
  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: #000;
    pointer-events: none;
  }
</style>
