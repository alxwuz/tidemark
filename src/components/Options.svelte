<script lang="ts">
  import { api } from '../lib/api';
  import { applies, fromPicker, readOptions, toHex, type Option } from '../lib/options';
  import { store } from '../lib/store.svelte';
  import Slider from './Slider.svelte';
  import Switch from './Switch.svelte';

  let { id, key }: { id: number; key: string } = $props();

  let options = $state.raw<Option[]>([]);
  let open = $state(false);

  $effect(() => {
    let current = true;
    api.wallpaperOptions(id).then(
      (raw) => current && (options = readOptions(raw)),
      () => {},
    );
    return () => (current = false);
  });

  const mine = $derived(store.settings.options[key] ?? {});
  const values = $derived({ ...Object.fromEntries(options.map((o) => [o.name, o.value])), ...mine });
  const shown = $derived(options.filter((o) => applies(o.condition, values)));

  function put(name: string, value: unknown) {
    store.set({ options: { ...store.settings.options, [key]: { ...mine, [name]: value } } });
  }
  function reset() {
    const { [key]: _, ...rest } = store.settings.options;
    store.set({ options: rest });
  }
</script>

{#if options.length}
  <div class="row">
    <button class="btn" aria-expanded={open} onclick={() => (open = !open)}>{open ? 'Hide options' : 'Options'}</button>
    {#if Object.keys(mine).length}<button class="btn" onclick={reset}>Reset options</button>{/if}
  </div>
  {#if open}
    <div class="list">
      {#each shown as o (o.name)}
        {#if o.type === 'heading'}
          <p class="heading">{o.label}</p>
        {:else if o.type === 'bool'}
          <Switch label={o.label} checked={!!values[o.name]} onchange={(v) => put(o.name, v)} />
        {:else if o.type === 'slider'}
          <Slider label={o.label} min={o.min} max={o.max} step={o.step} value={Number(values[o.name]) || 0} show={String(+(Number(values[o.name]) || 0).toFixed(2))} oninput={(v) => put(o.name, v)} />
        {:else}
          <label class={o.type}>
            <span>{o.label}</span>
            {#if o.type === 'combo'}
              <select class="field" value={String(values[o.name])} onchange={(e) => put(o.name, e.currentTarget.value)}>
                {#each o.choices as c (c.value)}<option value={c.value}>{c.name}</option>{/each}
              </select>
            {:else if o.type === 'color'}
              <input type="color" value={toHex(values[o.name])} oninput={(e) => put(o.name, fromPicker(e.currentTarget.value))} />
            {:else}
              <input class="field" value={String(values[o.name] ?? '')} maxlength="500" onchange={(e) => put(o.name, e.currentTarget.value)} />
            {/if}
          </label>
        {/if}
      {/each}
    </div>
  {/if}
{/if}

<style>
  .row {
    display: flex;
    gap: var(--s2);
    margin: var(--s2) 0;
  }

  .list {
    margin: var(--s2) 0 var(--s3);
    padding-left: var(--s3);
    border-left: 2px solid var(--line);
    overflow-wrap: anywhere;
  }

  .heading {
    padding: var(--s3) 0 var(--s1);
    color: var(--mist);
  }

  label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s3);
    min-height: 40px;
    padding: 3px 0;
  }

  label.combo,
  label.textinput {
    display: block;
  }

  label .field {
    margin-top: 4px;
    cursor: pointer;
  }

  label.textinput .field {
    cursor: text;
  }

  input[type='color'] {
    flex: none;
    width: 46px;
    height: 28px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
</style>
