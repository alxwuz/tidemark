<script lang="ts">
  import { store } from '../lib/store.svelte';
  import { timeOfDay } from '../lib/format';

  // The tide comes in during focus and goes out during breaks.
  const left = $derived(store.timer.remaining_ms / store.timer.duration_ms);
  const level = $derived(store.onBreak ? left : 1 - left);
  const running = $derived(store.timer.status === 'running');
  const labelled = $derived(store.timer.ends_at !== null && level > 0.03 && level < 0.86);
</script>

<div class={['tide', { running }]} style:transform="translateY({(1 - level) * 100}%)">
  <svg viewBox="0 0 1200 12" preserveAspectRatio="none" aria-hidden="true">
    <path class="water" d="M0 6C100 0 200 0 300 6S500 12 600 6 800 0 900 6s200 6 300 0V12H0Z" />
    <path class="edge" d="M0 6C100 0 200 0 300 6S500 12 600 6 800 0 900 6s200 6 300 0" />
  </svg>
  {#if labelled}
    <span class="until">Until {timeOfDay(store.timer.ends_at!)}</span>
  {/if}
</div>

<style>
  .tide {
    position: absolute;
    inset: 0;
    background: rgb(6 26 31 / var(--water));
    pointer-events: none;
    transition: transform var(--smooth) var(--ease);
  }

  .tide.running {
    transition: transform 1s linear;
  }

  svg {
    position: absolute;
    left: 0;
    bottom: 100%;
    width: 100%;
    height: 12px;
    margin-bottom: -0.5px;
  }

  .water {
    fill: rgb(6 26 31 / var(--water));
  }

  .edge {
    fill: none;
    stroke: var(--foam);
    stroke-width: 1.5;
    stroke-opacity: 0.75;
    vector-effect: non-scaling-stroke;
  }

  .until {
    position: absolute;
    right: var(--s6);
    bottom: calc(100% + 14px);
    padding: 3px 9px;
    border-radius: 6px;
    background: rgb(5 20 24 / 0.68);
    font-size: 14px;
  }
</style>
