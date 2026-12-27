<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, untrack } from 'svelte';
  import { Bookmark, ChevronDown, ChevronUp, ListMusic, Pause, Pencil, Play, SkipBack, SkipForward, Trash2, Volume2, X } from '@lucide/svelte';
  import { api, type SavedMusic } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import { errorText, parseLink, watchUrl, type Track } from '../lib/youtube';
  import Slider from './Slider.svelte';

  let { idle, hidden }: { idle: boolean; hidden: boolean } = $props();

  const PLAYING = 1;
  const BUFFERING = 3;
  const origin = new URL(store.server.app).origin;

  let frame = $state<HTMLIFrameElement>();

  let link = $state('');
  let track = $state<Track | null>(null);
  let now = $state({ state: -1, videoId: '', title: '', author: '', index: 0, count: 0 });
  let problem = $state('');
  let linkProblem = $state('');
  let saved = $state<SavedMusic[]>([]);
  let renaming = $state<number | null>(null);

  const s = $derived(store.settings);
  const playing = $derived(now.state === PLAYING || now.state === BUFFERING);
  const inList = $derived(now.count > 1);
  const savedIndex = $derived(
    track ? saved.findIndex((m) => m.video_id === track!.videoId && m.list_id === track!.listId) : -1,
  );
  const canStep = $derived(inList || (saved.length > 1 && savedIndex >= 0));
  const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

  function send(type: string, data: object = {}) {
    frame?.contentWindow?.postMessage({ to: 'tidemark-player', type, ...data }, origin);
  }

  function load(next: Track) {
    problem = '';
    now = { state: -1, videoId: next.videoId ?? '', title: '', author: '', index: 0, count: 0 };
    track = { ...next };
    paused.clear();
    // The first load waits for the player page itself.
    if (frame) sendLoad();
  }

  function sendLoad() {
    if (!track) return;
    send('volume', { value: volume });
    send('load', $state.snapshot(track));
  }

  function paste(e: SubmitEvent) {
    e.preventDefault();
    try {
      load(parseLink(link));
      link = '';
      linkProblem = '';
    } catch (err) {
      linkProblem = (err as Error).message;
    }
  }

  function toggle() {
    paused.clear();
    send(playing ? 'pause' : 'play');
  }

  function step(by: 1 | -1) {
    problem = '';
    if (inList) return send(by > 0 ? 'next' : 'previous');
    if (savedIndex < 0) return;
    const m = saved[(savedIndex + by + saved.length) % saved.length];
    load({ videoId: m.video_id, listId: m.list_id });
  }

  function onmessage(e: MessageEvent) {
    if (e.source !== frame?.contentWindow || e.origin !== origin || e.data?.from !== 'tidemark-player') return;
    const m = e.data;
    if (m.type === 'state') {
      now = { ...m, title: m.title || (m.videoId === now.videoId ? now.title : '') };
      if (m.state === PLAYING) problem = '';
      // A finished single song moves on through the saved list.
      if (m.state === 0 && !inList && canStep) step(1);
    } else if (m.type === 'error') {
      problem = errorText(m.code);
    } else if (m.type === 'offline') {
      problem = "Can't reach YouTube. Check your internet connection.";
    } else if (m.type === 'blocked') {
      problem = 'Press play in the video to start it.';
    }
  }

  // ---- breaks and mini mode ----

  const lowered = $derived(store.onBreak && s.music_on_break === 'lower');
  const volume = $derived(Math.round(s.music_volume * (lowered ? 0.3 : 1) * 100));
  $effect(() => send('volume', { value: volume }));

  /** Why the app paused the music. It resumes once no reason is left. */
  const paused = new Set<string>();
  function hold(reason: string, on: boolean) {
    if (on) {
      if (playing || paused.size) {
        paused.add(reason);
        send('pause');
      }
    } else if (paused.delete(reason) && !paused.size) {
      send('play');
    }
  }
  $effect(() => {
    const on = store.onBreak && s.music_on_break === 'pause';
    untrack(() => hold('break', on));
  });
  // The player must stay visible while it plays, and the mini window has no room for it.
  $effect(() => {
    const on = hidden;
    untrack(() => hold('mini', on));
  });

  // ---- saved music ----

  onMount(async () => {
    saved = await api.music();
  });

  async function update(work: Promise<SavedMusic[]>) {
    try {
      saved = await work;
    } catch (e) {
      store.say(`${e}`);
    }
  }

  function toggleSaved() {
    if (!track) return;
    if (savedIndex >= 0) return update(api.deleteMusic(saved[savedIndex].id));
    const title = now.title || 'Untitled';
    return update(api.saveMusic(track.listId ? `Playlist, ${title}` : title, track.videoId, track.listId));
  }

  function rename(e: Event & { currentTarget: HTMLInputElement }, m: SavedMusic) {
    const name = e.currentTarget.value.trim();
    renaming = null;
    if (name && name !== m.name) void update(api.renameMusic(m.id, name));
  }

  // ---- position ----

  let area = $state({ w: innerWidth, h: innerHeight });
  let size = $state({ w: 320, h: 200 });
  let dragging = $state<{ dx: number; dy: number } | null>(null);
  let at = $state<{ x: number; y: number } | null>(null);
  const EDGE = 16;
  const free = $derived({ x: Math.max(0, area.w - size.w - EDGE * 2), y: Math.max(0, area.h - size.h - EDGE * 2) });
  const place = $derived.by(() => {
    const p = at ?? { x: EDGE + s.music_x * free.x, y: EDGE + s.music_y * free.y };
    // An open panel pushes the player aside, so neither covers the other.
    const limit = area.w - (store.panel ? 400 : 0) - size.w - EDGE;
    return { x: Math.max(EDGE, Math.min(p.x, limit)), y: Math.max(EDGE, Math.min(p.y, EDGE + free.y)) };
  });

  function measure(el: HTMLElement) {
    const watch = new ResizeObserver(() => (size = { w: el.offsetWidth, h: el.offsetHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }

  function down(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging = { dx: e.clientX - place.x, dy: e.clientY - place.y };
  }
  function move(e: PointerEvent) {
    if (dragging) at = { x: e.clientX - dragging.dx, y: e.clientY - dragging.dy };
  }
  function up() {
    if (at) {
      store.set({
        music_x: free.x ? Math.min(1, Math.max(0, (place.x - EDGE) / free.x)) : 1,
        music_y: free.y ? Math.min(1, Math.max(0, (place.y - EDGE) / free.y)) : 1,
      });
    }
    dragging = null;
    at = null;
  }

  /** Clicking the video would trap the keyboard, and Space would stop working. */
  function release() {
    setTimeout(() => {
      if (frame && document.activeElement === frame) {
        frame.blur();
        window.focus();
      }
    });
  }
</script>

<svelte:window {onmessage} onblur={release} bind:innerWidth={area.w} bind:innerHeight={area.h} />

<section

  {@attach measure}
  aria-label="Music"
  class={['music', { compact: s.music_compact, idle: idle && track, dragging, hidden, loaded: track }]}
  style:transform="translate({place.x}px, {place.y}px)"
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    {#if track && now.videoId}<img src={thumb(now.videoId)} alt="" draggable="false" />{/if}
    <p title={now.title}>
      {#if track}
        {now.title || 'Loading'}
        {#if now.author && !s.music_compact}<small>{now.author}</small>{/if}
      {:else}
        Music
      {/if}
    </p>
    <button class="icon-btn small" title={s.music_compact ? 'Expand' : 'Collapse'} aria-label={s.music_compact ? 'Expand' : 'Collapse'} onclick={() => store.set({ music_compact: !s.music_compact })}>
      {#if s.music_compact}<ChevronDown size={17} />{:else}<ChevronUp size={17} />{/if}
    </button>
    <button class="icon-btn small" title="Close and stop music" aria-label="Close and stop music" onclick={() => store.set({ music_open: false })}><X size={17} /></button>
  </header>

  {#if track}
    <div class="player">
      <iframe bind:this={frame} src="{store.server.app}/player" title="YouTube player" allow="autoplay; encrypted-media" onload={sendLoad}></iframe>
    </div>
    {#if problem}
      <div class="problem" role="alert">
        <p>{problem}</p>
        <button class="btn" onclick={() => invoke('plugin:opener|open_url', { url: watchUrl({ videoId: now.videoId || track!.videoId, listId: track!.listId }) })}>Open on YouTube</button>
        {#if canStep}<button class="btn" onclick={() => step(1)}>Play next</button>{/if}
      </div>
    {/if}
    <div class="controls">
      <button class="icon-btn small" aria-label="Previous" title="Previous" disabled={!canStep} onclick={() => step(-1)}><SkipBack size={17} /></button>
      <button class="icon-btn" aria-label={playing ? 'Pause music' : 'Play music'} title={playing ? 'Pause music' : 'Play music'} onclick={toggle}>
        {#if playing}<Pause size={20} />{:else}<Play size={20} />{/if}
      </button>
      <button class="icon-btn small" aria-label="Next" title="Next" disabled={!canStep} onclick={() => step(1)}><SkipForward size={17} /></button>
      {#if !s.music_compact}
        <Volume2 size={16} />
        <Slider bare label="Music volume" value={s.music_volume} oninput={(v) => store.set({ music_volume: v })} />
      {:else}
        <span></span>
      {/if}
      <button class={['icon-btn', 'small', { saved: savedIndex >= 0 }]} aria-pressed={savedIndex >= 0} aria-label={savedIndex >= 0 ? 'Remove from saved' : 'Save'} title={savedIndex >= 0 ? 'Remove from saved' : 'Save'} onclick={toggleSaved}>
        <Bookmark size={17} fill={savedIndex >= 0 ? 'currentColor' : 'none'} />
      </button>
    </div>
  {/if}

  {#if !s.music_compact || !track}
    <form onsubmit={paste}>
      <input class="field" placeholder="Paste a YouTube link" aria-label="YouTube link" bind:value={link} oninput={() => (linkProblem = '')} />
      <button class="btn" disabled={!link.trim()}>Play</button>
    </form>
    {#if linkProblem}<p class="error" role="alert">{linkProblem}</p>{/if}
    {#if saved.length}
      <ul>
        {#each saved as m, i (m.id)}
          <li class={{ on: i === savedIndex }}>
            {#if renaming === m.id}
              <!-- svelte-ignore a11y_autofocus -->
              <input class="field" autofocus value={m.name} aria-label="Name" maxlength="120" onblur={(e) => rename(e, m)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {:else}
              <button class="pick" onclick={() => load({ videoId: m.video_id, listId: m.list_id })}>
                {#if m.video_id}<img src={thumb(m.video_id)} alt="" loading="lazy" />{:else}<span class="art"><ListMusic size={15} /></span>{/if}
                <span>{m.name}</span>
              </button>
              <button class="icon-btn small" aria-label="Rename {m.name}" title="Rename" onclick={() => (renaming = m.id)}><Pencil size={14} /></button>
              <button class="icon-btn small" aria-label="Remove {m.name}" title="Remove" onclick={() => update(api.deleteMusic(m.id))}><Trash2 size={14} /></button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
  .music {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 6;
    width: 320px;
    border-radius: 10px;
    background: var(--panel);
    transition: transform var(--smooth) var(--ease), background var(--smooth) var(--ease);
  }

  /* YouTube asks for a player of at least 200 by 200, so this is as small as it gets. */
  .music.compact.loaded {
    width: 200px;
  }

  .music.dragging {
    transition: none;
  }

  .music.hidden {
    visibility: hidden;
  }

  .dragging iframe {
    pointer-events: none;
  }

  header {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 46px;
    padding: 0 var(--s2) 0 var(--s3);
    cursor: grab;
    touch-action: none;
  }

  .dragging header {
    cursor: grabbing;
  }

  header p {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 550;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small {
    display: block;
    overflow: hidden;
    color: var(--mist);
    font-size: 12.5px;
    font-weight: 400;
    text-overflow: ellipsis;
  }

  img,
  .art {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 25px;
    border-radius: 3px;
    background: var(--deep);
    object-fit: cover;
  }

  header img {
    margin-right: var(--s2);
  }

  .compact header img {
    display: none;
  }

  .player {
    height: 200px;
    background: #000;
  }

  .idle .player {
    overflow: hidden;
    border-radius: 8px;
  }

  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
  }

  header,
  .controls,
  form,
  ul {
    transition: opacity var(--smooth) var(--ease);
  }

  /* When everything else fades, only the video stays. */
  .music.idle {
    background: transparent;
  }

  .idle header,
  .idle .controls,
  .idle form,
  .idle ul {
    opacity: 0;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: var(--s1);
    height: 52px;
    padding: 0 var(--s2);
  }

  .controls span {
    flex: 1;
  }

  .controls :global(svg) {
    flex: none;
  }

  .saved {
    color: var(--accent);
  }

  .problem {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
    padding: var(--s3) var(--s3) var(--s1);
  }

  .problem p {
    flex: 1 0 100%;
  }

  form {
    display: flex;
    gap: var(--s2);
    padding: 0 var(--s3) var(--s3);
  }

  .error {
    padding: 0 var(--s3) var(--s3);
    font-size: 14px;
  }

  ul {
    max-height: 152px;
    overflow-y: auto;
    padding: 0 var(--s2) var(--s2);
  }

  li {
    display: flex;
    align-items: center;
    border-radius: 6px;
  }

  li.on {
    background: var(--raised);
  }

  .pick {
    display: flex;
    align-items: center;
    gap: var(--s2);
    flex: 1;
    min-width: 0;
    padding: 6px 4px;
    text-align: left;
  }

  .pick span:last-child {
    overflow: hidden;
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  li .icon-btn {
    opacity: 0;
  }

  li:hover .icon-btn,
  li .icon-btn:focus-visible {
    opacity: 1;
  }
</style>
