<script lang="ts">
  import { fade } from 'svelte/transition';
  import { allBackgrounds, DEFAULT_TUNING, pick } from '../lib/backgrounds';
  import { store } from '../lib/store.svelte';
  import Media from './Media.svelte';
  import SceneCanvas from './SceneCanvas.svelte';

  const slot = $derived(store.editing ?? (store.onBreak ? 'break' : 'focus'));
  const bg = $derived(pick(allBackgrounds(store.imported), store.settings, slot));
  const tune = $derived(store.settings.tuning[bg.key] ?? DEFAULT_TUNING);

  const filter = $derived(
    [tune.blur && `blur(${tune.blur * 40}px)`, tune.brightness !== 1 && `brightness(${tune.brightness})`].filter(Boolean).join(' '),
  );

  function failed() {
    store.say(
      bg.type === 'video'
        ? `"${bg.name}" can't be played here. Convert it to MP4 (H.264) and import it again.`
        : `"${bg.name}" can't be shown. Try a PNG or JPEG version.`,
    );
  }
</script>

{#key bg.key}
  <div
    class="layer"
    transition:fade={{ duration: store.calm ? 0 : 250 }}
    style:filter={filter || null}
    style:transform={tune.blur ? `scale(${1 + tune.blur * 0.16})` : null}
  >
    {#if bg.type === 'scene'}
      <SceneCanvas scene={bg.scene} speed={tune.speed} />
    {:else}
      <Media {bg} speed={tune.speed} onfail={failed} />
    {/if}
  </div>
{/key}

<style>
  .layer {
    position: absolute;
    inset: 0;
  }
</style>
