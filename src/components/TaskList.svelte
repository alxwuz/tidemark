<script lang="ts">
  import { Check, Plus } from '@lucide/svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { slide } from 'svelte/transition';
  import { api, type Task } from '../lib/api';
  import { music } from '../lib/music.svelte';
  import { store } from '../lib/store.svelte';

  // The open tasks, on the main screen.
  let { idle }: { idle: boolean } = $props();

  let height = $state(innerHeight);
  let title = $state('');
  let el = $state<HTMLElement>();
  const room = $derived(Math.max(2, Math.min(6, Math.floor((height * 0.38 - 64) / 34))));

  /** Just ticked: they stay for a moment, crossed out, so a slip can be undone. */
  const leaving = new SvelteSet<number>();
  const timers = new Map<number, number>();
  const list = $derived(store.tasks.filter((t) => !t.done || leaving.has(t.id)).sort((a, b) => a.id - b.id));
  // The current task is always one of those shown.
  const shown = $derived.by(() => {
    const first = list.slice(0, room);
    const current = list.find((t) => t.id === store.timer.active_task);
    return current && !first.includes(current) ? [...first.slice(0, -1), current] : first;
  });

  // Makes room when the music bar is dragged up here.
  const shift = $derived(el ? music.clear(el.offsetLeft, 24, el.offsetWidth, 34 * (shown.length + 1)) - 24 : 0);

  async function run(work: Promise<Task[]>) {
    try {
      store.tasks = await work;
    } catch (e) {
      store.say(`${e}`);
    }
  }

  function tick(t: Task) {
    clearTimeout(timers.get(t.id));
    if (t.done) leaving.delete(t.id);
    else {
      leaving.add(t.id);
      timers.set(t.id, window.setTimeout(() => leaving.delete(t.id), 2500));
    }
    void run(api.setTask({ ...t, done: !t.done }));
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    void run(api.addTask(title));
    title = '';
  }
</script>

<svelte:window bind:innerHeight={height} />

<section bind:this={el} style:translate="0 {shift}px" aria-label="Tasks" class={{ idle, low: store.settings.video_corner === 'top-left' && !store.settings.video_hidden }}>
  <ul>
    {#each shown as t (t.id)}
      <li class={{ now: t.id === store.timer.active_task, done: t.done }} transition:slide={{ duration: store.calm ? 0 : 200 }}>
        <button class="tick" role="checkbox" aria-checked={t.done} aria-label="Done: {t.title}" onclick={() => tick(t)}>
          <i>{#if t.done}<Check size={13} strokeWidth={3.5} />{/if}</i>
        </button>
        <button class="name" disabled={t.done} title={t.title} onclick={() => api.chooseTask(t.id === store.timer.active_task ? null : t.id)}>{t.title}</button>
      </li>
    {/each}
  </ul>
  <div class="extra">
    {#if list.length > shown.length}
      <button class="more" onclick={() => store.togglePanel('tasks')}>{list.length - shown.length} more</button>
    {/if}
    <form onsubmit={add}>
      <Plus size={16} />
      <input placeholder="Add a task" aria-label="Add a task" maxlength="200" bind:value={title} class="field" />
    </form>
  </div>
</section>

<style>
  section {
    pointer-events: none;
    position: absolute;
    top: calc(var(--s5) + var(--top));
    left: clamp(24px, 4.5vw, 80px);
    width: min(320px, 38vw);
    transition: translate var(--smooth) var(--ease);
    text-shadow: var(--outline);
  }

  section.low {
    left: calc(200px + var(--s7));
  }

  li {
    display: flex;
    align-items: center;
    height: 34px;
    margin-left: -9px;
  }

  .tick {
    display: grid;
    place-items: center;
    flex: none;
    width: 36px;
    height: 34px;
  }

  i {
    display: grid;
    place-items: center;
    width: 19px;
    height: 19px;
    border: 1.75px solid var(--foam);
    border-radius: 50%;
    background: rgb(5 20 24 / 0.35);
    transition: background var(--quick) var(--ease), border-color var(--quick) var(--ease);
  }

  .tick:hover i {
    background: rgb(242 245 236 / 0.35);
  }

  .now i {
    border-color: var(--accent);
  }

  .done i {
    border-color: var(--foam);
    background: var(--foam);
    color: var(--deep);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 16px;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-shadow: inherit;
  }

  .now .name {
    font-weight: 650;
  }

  .done .name {
    opacity: 0.7;
    text-decoration: line-through;
  }

  .tick,
  .name,
  .extra form,
  .more {
    pointer-events: auto;
  }

  .extra {
    transition: opacity var(--smooth) var(--ease);
  }

  .idle .extra {
    opacity: 0;
  }

  .idle .extra form,
  .idle .more {
    pointer-events: none;
  }

  .more {
    padding: 4px 0 4px 27px;
    font-size: 14px;
    text-shadow: inherit;
  }

  .more:hover {
    text-decoration: underline;
  }

  form {
    display: flex;
    align-items: center;
    gap: 11px;
    height: 34px;
    padding-left: 1px;
  }

  form :global(svg) {
    flex: none;
    filter: drop-shadow(0 1px 4px rgb(4 18 22 / 0.8));
  }

  form .field {
    padding: 4px 0;
    border: 0;
    border-radius: 0;
    background: none;
    text-shadow: inherit;
  }

  form .field::placeholder {
    color: var(--foam);
  }

  form .field:focus {
    outline: 0;
    box-shadow: 0 1.5px var(--foam);
  }
</style>
