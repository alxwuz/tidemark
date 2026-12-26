<script lang="ts">
  import { ChartNoAxesColumn, Image, ListTodo, Maximize, Minimize, Music, PictureInPicture2, SlidersHorizontal } from '@lucide/svelte';
  import { store, type Panel } from '../lib/store.svelte';

  let { idle }: { idle: boolean } = $props();
  const panels: { id: Exclude<Panel, null>; name: string; icon: typeof Image }[] = [
    { id: 'tasks', name: 'Tasks', icon: ListTodo },
    { id: 'backgrounds', name: 'Backgrounds', icon: Image },
    { id: 'stats', name: 'Stats', icon: ChartNoAxesColumn },
    { id: 'settings', name: 'Settings', icon: SlidersHorizontal },
  ];
  const full = $derived(store.mode === 'focus');
</script>

<nav class={{ idle }} aria-label="Panels">
  {#each panels as p (p.id)}
    <button class="icon-btn" title={p.name} aria-label={p.name} aria-expanded={store.panel === p.id} onclick={() => store.togglePanel(p.id)}>
      <p.icon size={20} />
    </button>
  {/each}
  <button class="icon-btn" title="Music" aria-label="Music" aria-pressed={store.settings.music_open} onclick={() => store.set({ music_open: !store.settings.music_open })}>
    <Music size={20} />
  </button>
  <span></span>
  <button class="icon-btn" title="Mini window (M)" aria-label="Mini window" onclick={() => store.setMode('mini')}>
    <PictureInPicture2 size={20} />
  </button>
  <button class="icon-btn" title={full ? 'Leave fullscreen (F)' : 'Fullscreen (F)'} aria-label="Fullscreen" onclick={() => store.toggleMode('focus')}>
    {#if full}<Minimize size={20} />{:else}<Maximize size={20} />{/if}
  </button>
</nav>

<style>
  nav {
    position: absolute;
    top: var(--s4);
    right: var(--s5);
    display: flex;
    gap: var(--s1);
    filter: drop-shadow(0 1px 4px rgb(4 18 22 / 0.6));
    transition: opacity var(--smooth) var(--ease);
  }

  nav.idle {
    opacity: 0;
    pointer-events: none;
  }

  span {
    width: var(--s4);
  }
</style>
