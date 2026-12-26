<script lang="ts">
  // Each character sits in its own cell, so the clock never shifts as digits change.
  let { text }: { text: string } = $props();
</script>

<span class="clock" role="timer" aria-label={text}>
  {#each text.split('') as ch, i (i)}
    <span class={{ colon: ch === ':' }} aria-hidden="true">{ch}</span>
  {/each}
</span>

<style>
  .clock {
    display: inline-flex;
    font-family: var(--clock);
    line-height: 0.86;
  }

  .clock span {
    width: 0.56em;
    text-align: center;
  }

  .clock .colon {
    width: 0.27em;
  }
</style>
