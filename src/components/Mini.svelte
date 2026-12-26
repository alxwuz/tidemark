<script lang="ts">
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { Maximize2, Pause, Play } from '@lucide/svelte';
  import { api } from '../lib/api';
  import { clock, phaseName } from '../lib/format';
  import { store } from '../lib/store.svelte';
  import Clock from './Clock.svelte';

  const text = $derived(clock(store.timer.remaining_ms));
  const running = $derived(store.timer.status === 'running');

  function drag(e: MouseEvent) {
    if (e.button === 0 && !(e.target as Element).closest('button')) void getCurrentWindow().startDragging();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="mini" onmousedown={drag}>
  <div>
    <p>{phaseName[store.timer.phase]}</p>
    <div class={['time', { long: text.length > 5 }]}><Clock {text} /></div>
  </div>
  <div class="buttons">
    <button class="icon-btn" aria-label={running ? 'Pause' : 'Start'} title={running ? 'Pause (Space)' : 'Start (Space)'} onclick={api.toggle}>
      {#if running}<Pause size={20} />{:else}<Play size={20} />{/if}
    </button>
    <button class="icon-btn" aria-label="Full window" title="Full window (M)" onclick={() => store.setMode('normal')}>
      <Maximize2 size={18} />
    </button>
  </div>
</div>

<style>
  .mini {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--s3) 0 var(--s4);
    text-shadow: 0 1px 8px rgb(4 18 22 / 0.7);
  }

  p {
    margin-bottom: var(--s2);
    font-size: 14px;
    font-weight: 500;
  }

  .time {
    display: flex;
    font-size: 66px;
  }

  .time.long {
    font-size: 54px;
  }

  .buttons {
    display: grid;
    gap: 2px;
  }
</style>
