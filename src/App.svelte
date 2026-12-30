<script lang="ts">
  import { fade } from 'svelte/transition';
  import { api } from './lib/api';
  import { allBackgrounds, colourSource, pick } from './lib/backgrounds';
  import { music } from './lib/music.svelte';
  import { store } from './lib/store.svelte';
  import Background from './components/Background.svelte';
  import Gallery from './components/Gallery.svelte';
  import Main from './components/Main.svelte';
  import MusicBar from './components/MusicBar.svelte';
  import MusicPanel from './components/MusicPanel.svelte';
  import Player from './components/Player.svelte';
  import Settings from './components/Settings.svelte';
  import Stats from './components/Stats.svelte';
  import TaskList from './components/TaskList.svelte';
  import Tasks from './components/Tasks.svelte';
  import Tide from './components/Tide.svelte';
  import TopBar from './components/TopBar.svelte';

  const IDLE_AFTER = 3500;
  let still = $state(false);
  let timer = 0;

  /** Controls fade only while the timer runs, so a new user never loses them. */
  const idle = $derived(still && store.timer.status === 'running' && !store.panel);
  const bg = $derived(pick(allBackgrounds(store.imported), store.settings, store.editing ?? (store.onBreak ? 'break' : 'focus')));
  /** Bright scenes and unknown pictures need more shade behind the text. */
  const strong = $derived(bg.type !== 'scene' || bg.scene === 'fog' || bg.scene === 'lofi');

  /** The slim music bar takes a strip off the window, and the rest makes room. */
  const strip = $derived(music.track && store.settings.music_style === 'slim' ? (store.settings.music_y < 0.5 ? 'top' : 'bottom') : '');

  function wake() {
    still = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => (still = true), IDLE_AFTER);
  }
  wake();
  // From a wallpaper that has the mouse, see WebWallpaper.
  $effect(() => {
    window.addEventListener('tidemark-awake', wake);
    return () => window.removeEventListener('tidemark-awake', wake);
  });

  $effect(() => {
    document.documentElement.classList.toggle('calm', store.calm);
  });

  function typing(el: EventTarget | null) {
    return el instanceof HTMLElement && !!el.closest('input:not([type=range], [type=checkbox], [type=radio]), textarea, select');
  }

  function key(e: KeyboardEvent) {
    wake();
    if (e.key === 'Escape') {
      if (typing(e.target)) (e.target as HTMLElement).blur();
      else if (store.panel) store.panel = null;
      else if (store.mode !== 'normal') void store.setMode('normal');
      return;
    }
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    // A control reached with Tab keeps its normal Space behaviour.
    if (e.code === 'Space' && (e.target as Element).closest?.('button, input')) return;
    const actions: Record<string, () => unknown> = {
      Space: api.toggle,
      KeyS: api.skip,
      KeyR: api.reset,
      KeyF: () => store.toggleMode('focus'),
    };
    // Letters by what they type, so other keyboard layouts work too.
    const id = e.code === 'Space' ? 'Space' : `Key${e.key.toUpperCase()}`;
    if (actions[id]) {
      e.preventDefault();
      actions[id]();
    }
  }

  /** After a mouse click the button lets go of focus, so Space still starts the timer. */
  function click(e: MouseEvent) {
    const el = document.activeElement;
    if (e.detail > 0 && el instanceof HTMLElement && el.matches('button:not(.btn), input:not(.field, [type=number])')) el.blur();
  }
</script>

<svelte:window onkeydown={key} onpointermove={wake} onpointerdown={wake} onclick={click} oncontextmenu={(e) => !typing(e.target) && e.preventDefault()} />

<div
  class={['app', { break: store.onBreak, asleep: idle }]}
  style:--water={store.settings.water * 0.85}
  style:--strip={strip === 'top' ? '46px' : '0px'}
  style:--top="{(strip === 'top' ? 46 : 0) + store.inset}px"
  style:--bottom={strip === 'bottom' ? '34px' : '0px'}
>
  <Background />
  <div class={['shade', { strong }]} style:opacity={store.settings.shade}></div>
  {#if store.inset}<div class="handle" data-tauri-drag-region></div>{/if}
  <Tide />
  <Main {idle} />
  <TopBar {idle} />
  {#if store.settings.tasks_on_screen}<TaskList {idle} />{/if}
  {#if music.track}<MusicBar {idle} />{/if}
  {#if store.panel === 'music'}<MusicPanel />{/if}
  {#if store.panel === 'tasks'}<Tasks />{/if}
  {#if store.panel === 'backgrounds'}<Gallery />{/if}
  {#if store.panel === 'stats'}<Stats />{/if}
  {#if store.panel === 'settings'}<Settings />{/if}
  <Player scene={colourSource(bg, store.server.app)} />
  {#if store.notice}
    <p class="notice" role="status" transition:fade={{ duration: 180 }}>{store.notice}</p>
  {/if}
</div>

<style>
  .app {
    position: relative;
    height: 100%;
    /* Unlike hidden, this cannot be scrolled by focus or by script. */
    overflow: clip;
  }

  .app.break {
    --accent: var(--shoal);
  }

  /* Where the title bar would be. It moves the window, as people expect. */
  .handle {
    position: absolute;
    inset: 0 0 auto;
    height: 30px;
  }

  .asleep {
    cursor: none;
  }

  .shade {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(to top right, rgb(5 20 24 / 0.72), rgb(5 20 24 / 0.5) 34%, transparent 66%),
      linear-gradient(to bottom left, rgb(5 20 24 / 0.55), transparent 26%);
  }

  /* At full strength, white text stays above 4.5:1 even on a pure white picture.
     Below that, the outline on the text itself keeps it readable. */
  .shade.strong {
    background: radial-gradient(ellipse 122% 128% at 0 100%, rgb(5 20 24 / 0.76), rgb(5 20 24 / 0.69) 62%, transparent),
      radial-gradient(ellipse 50% 34% at 100% 0, rgb(5 20 24 / 0.7) 40%, transparent);
  }


  .notice {
    position: absolute;
    top: var(--s5);
    left: 50%;
    z-index: 9;
    max-width: 60ch;
    padding: 10px 18px;
    border-radius: 8px;
    background: var(--foam);
    color: var(--deep);
    transform: translateX(-50%);
  }
</style>
