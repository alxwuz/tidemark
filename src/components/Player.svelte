<script lang="ts">
  import { untrack } from 'svelte';
  import { EyeOff } from '@lucide/svelte';
  import { colourOf, fromHex, palette, type RGB } from '../lib/colour';
  import { music } from '../lib/music.svelte';
  import { store } from '../lib/store.svelte';

  // Holds the one YouTube player, and keeps music in step with the timer.
  let { mini, scene }: { mini: boolean; scene: RGB | string } = $props();

  let frame = $state<HTMLIFrameElement>();
  $effect(() => {
    music.frame = frame;
    return () => (music.frame = undefined);
  });

  const s = $derived(store.settings);
  // A problem brings the video back, because YouTube explains it there.
  const away = $derived(s.video_hidden && !music.problem && !music.stuck);

  $effect(() => music.send('volume', { value: music.volume }));
  $effect(() => {
    const on = store.onBreak && s.music_on_break === 'pause';
    untrack(() => music.hold('break', on));
  });
  // A visible player has no room in the mini window.
  $effect(() => {
    const on = mini && !away;
    untrack(() => music.hold('mini', on));
  });

  // The bar's colours follow the song, the background, or the user's pick.
  $effect(() => {
    const source: RGB | string = s.music_colour === 'own' ? fromHex(s.music_own) : s.music_colour === 'background' ? scene : music.cover;
    if (!source) return;
    if (typeof source !== 'string') {
      music.colours = palette(source);
      return;
    }
    let current = true;
    colourOf(source).then(
      (c) => current && (music.colours = palette(c)),
      () => {},
    );
    return () => (current = false);
  });

  /** Clicking the video would trap the keyboard, and Space would stop working. */
  function release() {
    setTimeout(() => {
      if (frame && document.activeElement === frame) {
        frame.blur();
        window.focus();
      }
    });
  }

  let area = $state({ w: innerWidth, h: innerHeight });
  const HIGH = 224;
  const top = $derived.by(() => {
    const strip = s.music_style === 'slim' ? (s.music_y < 0.5 ? { top: 46, bottom: 0 } : { top: 0, bottom: 46 }) : { top: 0, bottom: 0 };
    if (s.video_corner === 'top-left') return music.clear(24, 24 + strip.top, 200, HIGH);
    const x = area.w - 224 - (store.panel ? 392 : 0);
    if (s.video_corner === 'top-right') return music.clear(x, 68 + strip.top, 200, HIGH);
    return music.clear(x, area.h - HIGH - 24 - strip.bottom, 200, HIGH, true);
  });

  let dragging = $state<{ x: number; y: number; dx: number; dy: number } | null>(null);
  function down(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
  }
  function move(e: PointerEvent) {
    if (dragging) dragging = { ...dragging, dx: e.clientX - dragging.x, dy: e.clientY - dragging.y };
  }
  function up(e: PointerEvent) {
    if (dragging && Math.hypot(dragging.dx, dragging.dy) > 20) {
      const left = e.clientX < innerWidth / 2;
      store.set({ video_corner: left ? 'top-left' : e.clientY < innerHeight / 2 ? 'top-right' : 'bottom-right' });
    }
    dragging = null;
  }
</script>

<svelte:window bind:innerWidth={area.w} bind:innerHeight={area.h} onmessage={(e) => music.receive(e)} onblur={release} />

{#if music.track}
  <section
    aria-label="YouTube video"
    aria-hidden={away}
    class={['video', s.video_corner, { away: away || mini, dragging, panel: store.panel }]}
    style:top="{top}px"
    style:translate={dragging ? `${dragging.dx}px ${dragging.dy}px` : null}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <header onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (dragging = null)} title="Drag to another corner">
      <i></i>
      <button aria-label="Hide video" title="Hide video" tabindex={away ? -1 : 0} onclick={() => store.hideVideo()}><EyeOff size={14} /></button>
    </header>
    <iframe bind:this={frame} src="{store.server.app}/player" title="YouTube player" allow="autoplay; encrypted-media" onload={() => music.sendLoad()}></iframe>
  </section>
{/if}

<style>
  /* YouTube asks for a player of at least 200 by 200. */
  .video {
    position: absolute;
    z-index: 6;
    width: 200px;
    overflow: hidden;
    border-radius: 10px;
    background: var(--panel);
    transition: opacity var(--smooth) var(--ease), right var(--smooth) var(--ease), top var(--smooth) var(--ease);
  }

  .top-right,
  .bottom-right {
    right: 24px;
  }

  .top-left {
    left: 24px;
  }

  .top-right.panel,
  .bottom-right.panel {
    right: 416px;
  }

  .away {
    opacity: 0;
    pointer-events: none;
  }

  .dragging {
    z-index: 9;
  }

  .dragging iframe {
    pointer-events: none;
  }

  header {
    display: flex;
    align-items: center;
    height: 24px;
    padding: 0 4px 0 88px;
    cursor: grab;
    touch-action: none;
  }

  i {
    width: 24px;
    height: 3px;
    margin-right: auto;
    border-radius: 2px;
    background: var(--line);
  }

  button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 20px;
    color: var(--mist);
  }

  button:hover {
    color: var(--foam);
  }

  iframe {
    display: block;
    width: 200px;
    height: 200px;
    border: 0;
    background: #000;
  }
</style>
