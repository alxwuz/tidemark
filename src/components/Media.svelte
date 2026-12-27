<script lang="ts">
  import type { Background } from '../lib/backgrounds';
  import WebWallpaper from './WebWallpaper.svelte';
  import { store } from '../lib/store.svelte';

  interface Props {
    bg: Extract<Background, { id: number }>;
    speed?: number;
    onfail?: () => void;
  }
  let { bg, speed = 1, onfail }: Props = $props();

  const src = $derived(`${store.server.app}/media/${bg.id}`);
  const moving = $derived(store.visible && !store.calm);
  let video = $state<HTMLVideoElement>();

  $effect(() => {
    if (!video) return;
    video.playbackRate = speed;
    if (moving) video.play().catch(() => {});
    else video.pause();
  });

  /** An animated image cannot be paused, so its first frame is drawn instead. */
  function still(canvas: HTMLCanvasElement) {
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')?.drawImage(img, 0, 0);
    };
    img.onerror = () => onfail?.();
    img.src = src;
  }
</script>

{#if bg.type === 'video'}
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={video} {src} muted loop playsinline preload="auto" onloadeddata={(e) => (e.currentTarget.playbackRate = speed)} onerror={() => onfail?.()}></video>
{:else if bg.type === 'web'}
  <WebWallpaper {bg} />
{:else if bg.animated && !moving}
  <canvas {@attach still}></canvas>
{:else}
  <img {src} alt="" draggable="false" onerror={() => onfail?.()} />
{/if}

<style>
  video,
  img,
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
