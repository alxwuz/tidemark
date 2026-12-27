<script lang="ts">
  import { Music2, Pause, Play, SkipBack, SkipForward, X } from '@lucide/svelte';
  import { music } from '../lib/music.svelte';
  import { store } from '../lib/store.svelte';

  let { idle }: { idle: boolean } = $props();

  const EDGE = 20;
  const SNAP = 30;
  /** Where the free area starts, below the window buttons on macOS. */
  const high = $derived(EDGE + store.inset);
  const s = $derived(store.settings);
  const c = $derived(music.colours);
  const slim = $derived(s.music_style === 'slim');
  const part = $derived(music.time.total ? Math.min(1, music.time.at / music.time.total) : 0);

  // ---- position: free, but it settles onto edges and the middle ----

  let area = $state({ w: innerWidth, h: innerHeight });
  let size = $state({ w: 340, h: 76 });
  let drag = $state<{ dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const free = $derived({
    x: Math.max(0, area.w - (store.panel ? 400 : 0) - size.w - EDGE * 2),
    y: Math.max(0, area.h - size.h - EDGE * 2 - store.inset),
  });

  function settle(v: number, most: number) {
    const near = [0, most / 2, most].find((edge) => Math.abs(v - edge) < SNAP);
    return Math.min(most, Math.max(0, near ?? v));
  }
  const wanted = $derived(
    drag?.moved
      ? { x: EDGE + settle(drag.x - EDGE, free.x), y: high + settle(drag.y - high, free.y) }
      : { x: EDGE + s.music_x * free.x, y: high + s.music_y * free.y },
  );
  /** Never over the buttons at the top right. */
  const at = $derived({ x: wanted.x, y: wanted.x + size.w > area.w - 380 && !store.panel ? Math.max(66, wanted.y) : wanted.y });
  $effect(() => {
    music.bar = slim ? null : { ...at, ...size };
    return () => (music.bar = null);
  });
  /** The cover opens toward the middle of the window. */
  const right = $derived(s.music_x > 0.5);

  function measure(el: HTMLElement) {
    const watch = new ResizeObserver(() => {
      if (!el.matches('.cover')) size = { w: el.offsetWidth, h: el.offsetHeight };
      else size = { w: 76, h: 76 };
    });
    watch.observe(el);
    return () => watch.disconnect();
  }

  function down(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0 || (e.target as Element).closest('.buttons, .close')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag = { dx: e.clientX - at.x, dy: e.clientY - at.y, x: at.x, y: at.y, moved: false };
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const next = { ...drag, x: e.clientX - drag.dx, y: e.clientY - drag.dy };
    next.moved ||= Math.hypot(next.x - at.x, next.y - at.y) > 5;
    drag = next;
    if (slim && next.moved) store.set({ music_y: e.clientY < area.h / 2 ? 0 : 1 });
  }
  function up() {
    if (drag?.moved && !slim) {
      store.set({ music_x: free.x ? (at.x - EDGE) / free.x : 1, music_y: free.y ? (at.y - high) / free.y : 1 });
    } else if (drag && !drag.moved) {
      store.togglePanel('music');
    }
    drag = null;
  }
</script>

<svelte:window bind:innerWidth={area.w} bind:innerHeight={area.h} />

{#snippet cover(px: number)}
  <span class="art" style:width="{px}px" style:height="{px}px">
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="29.5" />
      <circle class="part" cx="32" cy="32" r="29.5" pathLength="100" stroke-dasharray="{part * 100} 100" />
    </svg>
    {#if music.cover}<img src={music.cover} alt="" draggable="false" />{:else}<span class="blank"><Music2 size={18} /></span>{/if}
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
  aria-label="Now playing"
  {@attach measure}
  class={['bar', s.music_style, { idle, dragging: drag?.moved, right, top: slim && s.music_y < 0.5, buttons: store.inset > 0, panel: store.panel }]}
  style:transform={slim ? null : `translate(${at.x}px, ${at.y}px)`}
  style:--bar={c.bar}
  style:--text={c.text}
  style:--soft={c.soft}
  style:--button={c.button}
  style:--icon={c.icon}
  style:--main={c.main}
  style:--track={c.track}
  style:--part={part}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={() => (drag = null)}
>
  {@render cover(slim ? 34 : 58)}
  <button class="names" title="Open music" onclick={(e) => e.detail === 0 && store.togglePanel('music')}>
    <b>{music.now.title || 'Loading'}</b>
    <span>{music.problem || music.now.author || ' '}</span>
  </button>
  <div class="buttons">
    <button aria-label="Previous" title="Previous" disabled={!music.canStep} onclick={() => music.step(-1)}><SkipBack size={slim ? 14 : 17} fill="currentColor" /></button>
    <button class="main" aria-label={music.playing ? 'Pause music' : 'Play music'} title={music.playing ? 'Pause' : 'Play'} onclick={() => music.toggle()}>
      {#if music.playing}<Pause size={slim ? 15 : 19} fill="currentColor" strokeWidth={1.5} />{:else}<Play size={slim ? 15 : 19} fill="currentColor" />{/if}
    </button>
    <button aria-label="Next" title="Next" disabled={!music.canStep} onclick={() => music.step(1)}><SkipForward size={slim ? 14 : 17} fill="currentColor" /></button>
  </div>
  <button class="close" aria-label="Stop music" title="Stop music" onclick={() => music.stop()}><X size={12} strokeWidth={3} /></button>
</section>

<style>
  .bar {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 7;
    display: flex;
    align-items: center;
    gap: var(--s3);
    width: 344px;
    height: 76px;
    padding: 0 12px 0 9px;
    border-radius: 38px;
    background: var(--bar);
    color: var(--text);
    cursor: grab;
    touch-action: none;
    transition: transform var(--smooth) var(--ease), opacity var(--smooth) var(--ease), background 250ms var(--ease);
  }

  .bar.dragging {
    cursor: grabbing;
    transition: background 250ms var(--ease);
  }

  .bar.idle {
    opacity: 0;
    pointer-events: none;
  }

  .art {
    position: relative;
    flex: none;
  }

  svg {
    position: absolute;
    inset: 0;
    transform: rotate(-90deg);
  }

  .buttons :global(svg) {
    position: static;
    transform: none;
  }

  circle {
    fill: none;
    stroke: var(--track);
    stroke-width: 5;
  }

  .part {
    stroke: var(--button);
    stroke-linecap: round;
    transition: stroke-dasharray 500ms linear;
  }

  img,
  .blank {
    position: absolute;
    inset: 13%;
    display: grid;
    place-items: center;
    width: 74%;
    height: 74%;
    border-radius: 50%;
    background: var(--track);
    object-fit: cover;
  }

  .names {
    flex: 1;
    min-width: 0;
    height: 100%;
    cursor: inherit;
    text-align: left;
    line-height: 1.25;
  }

  b,
  .names span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  b {
    font-size: 16px;
    font-weight: 600;
  }

  .names span {
    color: var(--soft);
    font-size: 14px;
  }

  .buttons {
    display: flex;
    gap: 6px;
  }

  .buttons button {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--button);
    color: var(--icon);
    transition: transform var(--quick) var(--ease), opacity var(--quick) var(--ease);
  }

  .buttons button:hover:not(:disabled) {
    transform: scale(1.07);
  }

  .buttons button:disabled {
    opacity: 0.5;
  }

  .buttons .main {
    background: var(--main);
    color: var(--text);
  }

  .close {
    position: absolute;
    top: -4px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--deep);
    color: var(--foam);
    opacity: 0;
    transition: opacity var(--quick) var(--ease);
  }

  .bar:hover .close,
  .close:focus-visible {
    opacity: 1;
  }

  /* A thin strip along the top or bottom of the window. */
  .slim {
    top: auto;
    right: 0;
    bottom: 0;
    width: auto;
    height: 46px;
    border-radius: 0;
    transition: right var(--smooth) var(--ease), opacity var(--smooth) var(--ease), background 250ms var(--ease);
  }

  .slim.top {
    top: 0;
    bottom: auto;
  }

  .slim.top.buttons {
    padding-left: 84px;
  }

  .slim.panel {
    right: 400px;
  }

  .slim::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    width: calc(var(--part) * 100%);
    height: 3px;
    background: var(--button);
    transition: width 500ms linear;
  }

  .slim circle {
    display: none;
  }

  .slim img,
  .slim .blank {
    inset: 0;
    width: 100%;
    height: 100%;
    border-radius: 6px;
  }

  .slim .names {
    display: flex;
    align-items: center;
    gap: var(--s3);
  }

  .slim .names span {
    flex-shrink: 2;
  }

  .slim .buttons button {
    width: 30px;
    height: 30px;
  }

  .slim .close {
    position: static;
    margin-left: var(--s1);
    opacity: 1;
  }

  /* Only the cover, until the pointer is on it. */
  .bar.cover {
    width: 76px;
    overflow: hidden;
    transition: transform var(--smooth) var(--ease), width var(--smooth) var(--ease), margin var(--smooth) var(--ease),
      opacity var(--smooth) var(--ease);
  }

  .bar.cover .names,
  .bar.cover .close {
    display: none;
  }

  .bar.cover .buttons {
    opacity: 0;
    transition: opacity var(--quick) var(--ease);
  }

  .bar.cover:hover,
  .bar.cover:focus-within {
    width: 226px;
  }

  .bar.cover.right:hover,
  .bar.cover.right:focus-within {
    margin-left: -150px;
  }

  .bar.cover:hover .buttons,
  .bar.cover:focus-within .buttons {
    opacity: 1;
  }

  /* No bar behind it, only the parts. */
  .clear {
    background: transparent;
    color: var(--foam);
    text-shadow: 0 0 3px rgb(4 18 22 / 0.9), 0 1px 10px rgb(4 18 22 / 0.8);
  }

  .clear .names span {
    color: var(--foam);
  }

  .clear circle:first-child {
    stroke: rgb(5 20 24 / 0.55);
  }

  .clear .part {
    stroke: var(--bar);
  }
</style>
