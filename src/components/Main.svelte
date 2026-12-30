<script lang="ts">
  import { Pause, Play, RotateCcw, SkipForward } from '@lucide/svelte';
  import { api } from '../lib/api';
  import { clock, phaseName } from '../lib/format';
  import { store } from '../lib/store.svelte';
  import Clock from './Clock.svelte';

  let { idle }: { idle: boolean } = $props();
  const t = $derived(store.timer);
  const text = $derived(clock(t.remaining_ms));
  const verb = $derived(t.status === 'running' ? 'Pause' : t.status === 'paused' ? 'Resume' : 'Start');
</script>

<main class={{ long: text.length > 5 }}>
  <p class="phase">
    {phaseName[t.phase]}
    {#if t.phase !== 'long_break'}
      <span class="rounds" role="img" aria-label="Round {t.round} of {t.rounds}" title="Round {t.round} of {t.rounds}">
        {#each { length: t.rounds }, i}
          <i class={{ done: i < t.done, now: i === t.round - 1 && t.phase === 'focus' }}></i>
        {/each}
      </span>
    {/if}
  </p>
  <div class="time"><Clock {text} /></div>
  {#if !store.settings.tasks_on_screen}<p class="task">{store.activeTask?.title ?? ''}</p>{/if}
  <div class={['controls', { idle }]}>
    <button class="primary" onclick={api.toggle}>
      {#if t.status === 'running'}<Pause size={18} />{:else}<Play size={18} />{/if}
      {verb}
    </button>
    <button class="icon-btn" onclick={api.skip} title="Skip to the next session (S)" aria-label="Skip">
      <SkipForward size={20} />
    </button>
    <button class="icon-btn" onclick={api.reset} title="Reset this session (R)" aria-label="Reset" disabled={t.status === 'idle'}>
      <RotateCcw size={20} />
    </button>
  </div>
</main>

<style>
  main {
    /* Clicks between the controls belong to the wallpaper. */
    pointer-events: none;
    --size: min(21vw, 40vh);
    position: absolute;
    left: clamp(24px, 4.5vw, 80px);
    bottom: calc(clamp(24px, 5.5vh, 64px) + var(--bottom));
    text-shadow: 0 0 3px rgb(4 18 22 / 0.7), 0 1px 16px rgb(4 18 22 / 0.6);
  }

  main.long {
    --size: min(17vw, 36vh);
  }

  .phase,
  .task {
    text-shadow: var(--outline);
  }

  .phase {
    display: flex;
    align-items: center;
    gap: var(--s4);
    font-size: clamp(17px, 1.7vw, 24px);
    font-weight: 500;
  }

  .rounds {
    display: flex;
    gap: 7px;
  }

  .rounds i {
    width: 9px;
    height: 9px;
    border: 1.5px solid var(--foam);
    border-radius: 50%;
    transition: background var(--smooth) var(--ease), border-color var(--smooth) var(--ease);
  }

  .rounds .done {
    background: var(--foam);
  }

  .rounds .now {
    border-color: var(--accent);
    background: var(--accent);
  }

  .time {
    display: flex;
    margin: var(--s4) 0 var(--s3) -0.03em;
    font-size: var(--size);
  }

  .task {
    max-width: min(52ch, 60vw);
    height: 1.45em;
    overflow: hidden;
    font-size: 17px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .controls {
    pointer-events: auto;
    width: fit-content;
    display: flex;
    align-items: center;
    gap: var(--s2);
    margin-top: var(--s4);
    transition: opacity var(--smooth) var(--ease);
  }

  .controls.idle {
    opacity: 0;
    pointer-events: none;
  }

  .primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s2);
    min-width: 118px;
    height: 44px;
    margin-right: var(--s2);
    padding: 0 var(--s5) 0 var(--s4);
    border-radius: 22px;
    background: var(--foam);
    color: var(--deep);
    font-weight: 600;
    text-shadow: none;
    transition: background var(--quick) var(--ease);
  }

  .primary:hover {
    background: var(--accent);
  }
</style>
