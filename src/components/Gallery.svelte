<script lang="ts">
  import { onMount } from 'svelte';
  import { FileArchive, FolderOpen, Globe, Plus, Trash2 } from '@lucide/svelte';
  import { api, type Tuning } from '../lib/api';
  import { allBackgrounds, DEFAULT_TUNING, pick, type Background } from '../lib/backgrounds';
  import { Renderer } from '../lib/renderer';
  import { store } from '../lib/store.svelte';
  import Choice from './Choice.svelte';
  import Drawer from './Drawer.svelte';
  import Media from './Media.svelte';
  import Options from './Options.svelte';
  import Switch from './Switch.svelte';
  import Slider from './Slider.svelte';

  const WIDTH = 240;
  const HEIGHT = 150;

  let slot = $state<'focus' | 'break'>(store.onBreak ? 'break' : 'focus');
  let importing = $state(false);
  let deleting = $state(0);
  let chosen = $state<number[]>([]);
  let done = $state(0);
  let assets = $state<string | null>(null);
  api.assetsFolder().then((a) => (assets = a), () => {});

  async function chooseAssets() {
    try {
      const picked = await api.chooseAssets();
      if (!picked) return;
      assets = picked;
      store.say('Folder saved. Add a wallpaper again to use the real pictures in it.');
    } catch (e) {
      store.say(`${e}`);
    }
  }

  const kinds = { video: 'Video', web: 'Web page', scene: 'Scene' };

  async function findWallpapers(zip: boolean) {
    importing = true;
    try {
      const list = await api.findWallpapers(zip);
      if (list) store.found = list;
    } catch (e) {
      store.say(`${e}`);
    } finally {
      importing = false;
    }
  }

  // One that can be used is ticked already. A long list starts empty, so a
  // whole library is never copied by accident.
  $effect(() => {
    const usable = (store.found ?? []).flatMap((f, i) => (f.kind ? [i] : []));
    chosen = usable.length === 1 ? usable : [];
  });

  async function addFound() {
    importing = true;
    done = 0;
    let last = 0;
    const problems: string[] = [];
    for (const index of [...chosen]) {
      try {
        last = await api.addWallpaper(index);
      } catch (e) {
        problems.push(`${e}`);
      }
      done++;
    }
    store.imported = await api.backgrounds();
    if (last) choose(`file:${last}`);
    if (problems.length) store.say(problems[0]);
    importing = false;
    store.found = null;
  }

  const all = $derived(allBackgrounds(store.imported));
  const current = $derived(pick(all, store.settings, slot));
  const same = $derived(slot === 'break' && !store.settings.break_bg);
  const tune = $derived(store.settings.tuning[current.key] ?? DEFAULT_TUNING);

  $effect(() => {
    store.editing = slot;
    return () => (store.editing = null);
  });

  function choose(key: string) {
    store.set(slot === 'focus' ? { focus_bg: key } : { break_bg: key });
  }

  function adjust(change: Partial<Tuning>) {
    store.set({ tuning: { ...store.settings.tuning, [current.key]: { ...tune, ...change } } });
  }

  async function add() {
    importing = true;
    try {
      const id = await api.importBackgrounds();
      if (id) {
        store.imported = await api.backgrounds();
        choose(`file:${id}`);
      }
    } catch (e) {
      store.say(`${e}`);
    } finally {
      importing = false;
    }
  }

  async function remove(bg: Background) {
    if (!('id' in bg)) return;
    if (deleting !== bg.id) {
      deleting = bg.id;
      return;
    }
    if (store.settings.focus_bg === bg.key) store.set({ focus_bg: 'scene:ocean' });
    if (store.settings.break_bg === bg.key) store.set({ break_bg: null });
    try {
      store.imported = await api.deleteBackground(bg.id);
      localStorage.removeItem(`wallpaper:${bg.id}`);
    } catch (e) {
      store.say(`${e}`);
    }
  }

  // One WebGL context draws every preview in turn, then copies it out.
  const canvases = new Map<string, HTMLCanvasElement>();
  const preview = (scene: string) => (canvas: HTMLCanvasElement) => {
    canvases.set(scene, canvas);
    return () => canvases.delete(scene);
  };

  onMount(() => {
    const source = document.createElement('canvas');
    source.width = WIDTH;
    source.height = HEIGHT;
    let renderer: Renderer;
    try {
      renderer = new Renderer(source);
    } catch {
      return;
    }
    let frame = 0;
    let turn = 0;
    const draw = (scene: string, canvas: HTMLCanvasElement) => {
      renderer.draw(scene, 40 + performance.now() / 1000);
      canvas.getContext('2d')?.drawImage(source, 0, 0);
    };
    for (const [scene, canvas] of canvases) draw(scene, canvas);
    const loop = () => {
      frame = requestAnimationFrame(loop);
      if (!store.visible || store.calm) return;
      const list = [...canvases];
      const [scene, canvas] = list[turn++ % list.length];
      draw(scene, canvas);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      renderer.dispose();
    };
  });
</script>

<Drawer title="Backgrounds">
  {#if store.found}
    <div class="found">
      {#if store.found.length === 0}
        <p>No Wallpaper Engine wallpapers in that folder. Pick a folder that has a project.json file in it, or one that holds several of them.</p>
      {:else}
        <h3>Choose wallpapers to add</h3>
        <ul class="list">
          {#each store.found as f, i (i)}
            <li>
              <label class={{ off: !f.kind }}>
                <input type="checkbox" disabled={!f.kind || importing} checked={chosen.includes(i)} onchange={(e) => (chosen = e.currentTarget.checked ? [...chosen, i] : chosen.filter((c) => c !== i))} />
                <span>{f.title}<small>{f.problem ?? (f.kind && kinds[f.kind])}</small></span>
              </label>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="row">
        {#if store.found.length}
          <button class="btn go" disabled={!chosen.length || importing} onclick={addFound}>
            {importing ? `Adding ${Math.min(done + 1, chosen.length)} of ${chosen.length}` : `Add ${chosen.length || ''}`}
          </button>
        {/if}
        <button class="btn" disabled={importing} onclick={() => (store.found = null)}>{store.found.length ? 'Cancel' : 'Close'}</button>
      </div>
    </div>
  {/if}

  <Choice
    label="Choose the background for"
    hideLabel
    value={slot}
    options={[
      { value: 'focus', name: 'Focus' },
      { value: 'break', name: 'Breaks' },
    ]}
    onchange={(v) => (slot = v)}
  />
  {#if slot === 'break'}
    <label class="same">
      <input type="checkbox" checked={same} onchange={(e) => store.set({ break_bg: e.currentTarget.checked ? null : store.settings.focus_bg })} />
      Same as focus
    </label>
  {/if}

  <ul>
    {#each all as bg (bg.key)}
      <li>
        <button class={['pick', { on: bg.key === current.key && !same }]} aria-pressed={bg.key === current.key} onclick={() => choose(bg.key)}>
          <span class="thumb">
            {#if bg.type === 'scene'}
              <canvas width={WIDTH} height={HEIGHT} {@attach preview(bg.scene)}></canvas>
            {:else if bg.type === 'web'}
              <span class="blank"><Globe size={22} /></span>
              <img src="{store.server.app}/preview/{bg.id}" alt="" onerror={(e) => ((e.currentTarget as HTMLElement).hidden = true)} />
            {:else}
              <Media {bg} />
            {/if}
          </span>
          <span class="name">{bg.name}</span>
        </button>
        {#if 'id' in bg}
          <button class={['delete', { sure: deleting === bg.id }]} aria-label="Delete {bg.name}" title="Delete" onclick={() => remove(bg)} onblur={() => (deleting = 0)} onmouseleave={() => (deleting = 0)}>
            {#if deleting === bg.id}Delete?{:else}<Trash2 size={15} />{/if}
          </button>
        {/if}
      </li>
    {/each}
    <li>
      <button class="add" onclick={add} disabled={importing}>
        <Plus size={20} />
        {importing ? 'Adding' : 'Add your own'}
      </button>
      <span class="name quiet">MP4, WebM, GIF, image</span>
    </li>
  </ul>

  <section class="engine">
    <h3>From Wallpaper Engine</h3>
    <p class="quiet note">Choose a wallpaper's folder or a zip of it.</p>
    <div class="row">
      <button class="btn" onclick={() => findWallpapers(false)} disabled={importing}><FolderOpen size={17} />Folder</button>
      <button class="btn" onclick={() => findWallpapers(true)} disabled={importing}><FileArchive size={17} />Zip file</button>
    </div>
    <p class="quiet note">
      {#if assets}
        Using your assets folder for petals, leaves, snow and more.
      {:else}
        Own Wallpaper Engine? Choose its assets folder to get its real petals, leaves and snow.
      {/if}
      <button class="link" onclick={chooseAssets} title={assets}>{assets ? 'Change folder' : 'Choose assets folder'}</button>
    </p>
  </section>

  <section>
    <h3>{current.name}</h3>
    {#if 'clicks' in current && current.clicks}
      <Switch label="Click and drag the wallpaper" checked={store.settings.wallpaper_clicks} onchange={(wallpaper_clicks) => store.set({ wallpaper_clicks })} />
    {/if}
    {#if current.type === 'web'}{#key current.key}<Options id={current.id} key={current.key} />{/key}{/if}
    <Slider label="Brightness" min={0.2} max={1.8} value={tune.brightness} oninput={(brightness) => adjust({ brightness })} />
    <Slider label="Blur" value={tune.blur} oninput={(blur) => adjust({ blur })} />
    <Slider
      label="Speed"
      min={0.25}
      max={2}
      step={0.05}
      value={tune.speed}
      show={current.type === 'image' ? 'Fixed for images' : current.type === 'web' ? 'Set by the wallpaper' : `${tune.speed.toFixed(2)}×`}
      disabled={current.type === 'image' || current.type === 'web'}
      oninput={(speed) => adjust({ speed })}
    />
  </section>

  <section>
    <h3>Over every background</h3>
    <Slider label="Under the water" value={store.settings.water} oninput={(water) => store.set({ water })} />
    <Slider label="Shadow behind text" value={store.settings.shade} oninput={(shade) => store.set({ shade })} />
  </section>

  <section>
    <h3>Wallpaper sound</h3>
    <Switch label="Play sound from wallpapers" checked={store.settings.wallpaper_sound} onchange={(wallpaper_sound) => store.set({ wallpaper_sound })} />
    {#if store.settings.wallpaper_sound}
      <Slider label="Wallpaper volume" value={store.settings.wallpaper_volume} oninput={(wallpaper_volume) => store.set({ wallpaper_volume })} />
    {/if}
  </section>

  <section>
    <h3>Performance</h3>
    <Choice
      label="Frame limit for scenes"
      value={store.settings.fps_cap}
      options={[
        { value: 30, name: '30 FPS' },
        { value: 60, name: '60 FPS' },
        { value: 0, name: 'Unlimited' },
      ]}
      onchange={(fps_cap) => store.set({ fps_cap })}
    />
    <Choice
      label="Motion"
      value={store.settings.motion}
      options={[
        { value: 'system', name: 'Like system' },
        { value: 'full', name: 'Always' },
        { value: 'reduced', name: 'Still' },
      ]}
      onchange={(motion) => store.set({ motion })}
    />
    <p class="quiet note">Backgrounds stop moving when you can't see the window. Their sound plays on.</p>
  </section>
</Drawer>

<style>
  .same {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2) 0 0;
    cursor: pointer;
  }

  .same input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }

  ul {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s4) var(--s3);
    margin: var(--s4) 0 var(--s5);
  }

  li {
    position: relative;
    min-width: 0;
  }

  .pick {
    display: block;
    width: 100%;
    text-align: left;
  }

  .thumb,
  .add {
    display: block;
    width: 100%;
    aspect-ratio: 8 / 5;
    overflow: hidden;
    border-radius: 6px;
  }

  .thumb {
    outline: 2px solid transparent;
    outline-offset: 2px;
    background: var(--deep);
    transition: outline-color var(--quick) var(--ease);
  }

  .pick:hover .thumb {
    outline-color: var(--line);
  }

  .pick.on .thumb {
    outline-color: var(--accent);
  }

  .thumb {
    position: relative;
  }

  .blank {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--mist);
  }

  .thumb img {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .thumb :global(img[hidden]) {
    display: none;
  }

  .thumb canvas {
    display: block;
    width: 100%;
    height: 100%;
  }

  .name {
    display: block;
    margin-top: 6px;
    overflow: hidden;
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .add {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: var(--s1);
    border: 1.5px dashed var(--line);
    transition: border-color var(--quick) var(--ease);
  }

  .add:hover {
    border-color: var(--mist);
  }

  .link {
    color: var(--foam);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .engine .row {
    margin-top: var(--s2);
  }

  .engine .btn {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--s2);
  }

  .found {
    margin-bottom: var(--s5);
  }

  .list {
    display: block;
    max-height: 300px;
    margin: var(--s2) 0 var(--s3);
    overflow-y: auto;
  }

  .list label {
    display: flex;
    align-items: flex-start;
    gap: var(--s3);
    padding: 7px 0;
  }

  .list label span {
    min-width: 0;
    overflow-wrap: anywhere;
    line-height: 1.3;
  }

  .list small {
    display: block;
    color: var(--mist);
    font-size: 13px;
  }

  .list .off {
    color: var(--mist);
  }

  .list input {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
    accent-color: var(--accent);
  }

  .row {
    display: flex;
    gap: var(--s2);
  }

  .go {
    background: var(--foam);
    color: var(--deep);
    font-weight: 600;
  }

  .go:hover:not(:disabled) {
    background: var(--accent);
  }

  .delete {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    min-width: 28px;
    height: 28px;
    border-radius: 6px;
    background: var(--deep);
    font-size: 13px;
    opacity: 0;
    transition: opacity var(--quick) var(--ease);
  }

  li:hover .delete,
  .delete:focus-visible,
  .delete.sure {
    opacity: 1;
  }

  .delete.sure {
    padding: 0 10px;
    background: var(--flare);
    color: var(--deep);
    font-weight: 600;
  }

  section + section {
    margin-top: var(--s5);
  }

  h3 {
    margin-bottom: var(--s1);
    font-size: 16px;
    font-weight: 650;
  }

  .note {
    padding-top: var(--s1);
    font-size: 13.5px;
  }
</style>
