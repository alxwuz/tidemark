<script lang="ts">
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  import { cubicOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';
  import { store } from '../lib/store.svelte';

  let { title, children }: { title: string; children: Snippet } = $props();
</script>

<aside aria-label={title} transition:fly={{ x: 400, opacity: 1, duration: store.calm ? 0 : 220, easing: cubicOut }}>
  <header>
    <h2>{title}</h2>
    <button class="icon-btn" aria-label="Close" title="Close (Esc)" onclick={() => (store.panel = null)}><X size={20} /></button>
  </header>
  <div class="body">{@render children()}</div>
</aside>

<style>
  aside {
    position: absolute;
    inset: 0 0 0 auto;
    z-index: 5;
    display: flex;
    flex-direction: column;
    width: 400px;
    background: var(--panel);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--s4) var(--s5) var(--s3);
  }

  h2 {
    font: 400 28px/1.2 var(--clock);
  }

  .body {
    flex: 1;
    overflow-y: auto;
    padding: var(--s2) var(--s5) var(--s6);
  }
</style>
