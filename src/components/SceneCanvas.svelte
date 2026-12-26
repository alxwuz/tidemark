<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Pacer, Renderer } from '../lib/renderer';
  import { store } from '../lib/store.svelte';

  let { scene, speed }: { scene: string; speed: number } = $props();

  // Shader cost grows with pixels, and these soft scenes hide a lower
  // resolution well, so there is a ceiling even on 5K displays.
  const MAX_PIXELS = 1_700_000;

  let canvas: HTMLCanvasElement;
  let renderer: Renderer | undefined;
  let failed = $state(false);
  let time = 40;
  let quality = 1;
  let frame = 0;

  const moving = $derived(store.visible && !store.calm);

  function fit() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (w * h))) * quality;
    const [pw, ph] = [Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio))];
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      renderer?.draw(scene, time);
    }
  }

  onMount(() => {
    try {
      renderer = new Renderer(canvas);
      fit();
      renderer.draw(scene, time);
    } catch (e) {
      console.error(e);
      failed = true;
      return;
    }
    const watch = new ResizeObserver(fit);
    watch.observe(canvas);
    return () => watch.disconnect();
  });

  onDestroy(() => {
    cancelAnimationFrame(frame);
    renderer?.dispose();
  });

  $effect(() => {
    if (!moving || failed) return;
    const pacer = new Pacer();
    let last = performance.now();
    let slow = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const cap = store.settings.fps_cap;
      if (!pacer.due(now, cap)) return;
      const took = now - last;
      last = now;
      time += (Math.min(took, 100) / 1000) * speed;
      renderer?.draw(scene, time);
      // On a weak graphics chip, drop resolution until it keeps up.
      slow = took > Math.max(1000 / (cap || 60), 16.7) * 1.7 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 24 && quality > 0.4) {
        quality *= 0.8;
        slow = 0;
        fit();
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  });
</script>

<canvas bind:this={canvas} class={{ failed }}></canvas>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }

  .failed {
    background: linear-gradient(#24565c, #0c2226);
  }
</style>
