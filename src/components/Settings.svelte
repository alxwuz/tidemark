<script lang="ts">
  import { Play } from '@lucide/svelte';
  import { api, type Settings } from '../lib/api';
  import { shortcutLabel } from '../lib/format';
  import { comboFrom } from '../lib/shortcut';
  import { store } from '../lib/store.svelte';
  import Choice from './Choice.svelte';
  import Drawer from './Drawer.svelte';
  import Slider from './Slider.svelte';
  import Stepper from './Stepper.svelte';
  import Switch from './Switch.svelte';

  const s = $derived(store.settings);
  const soundNames: Record<string, string> = { bell: 'Bell', chimes: 'Chimes', marimba: 'Marimba', bowl: 'Singing bowl', wave: 'Wave' };

  type Key = 'shortcut_toggle' | 'shortcut_skip' | 'shortcut_mini';
  const keys: { key: Key; name: string }[] = [
    { key: 'shortcut_toggle', name: 'Start or pause' },
    { key: 'shortcut_skip', name: 'Skip' },
    { key: 'shortcut_mini', name: 'Mini window' },
  ];
  let recording = $state<Key | null>(null);

  function record(e: KeyboardEvent, key: Key) {
    if (recording !== key) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recording = null;
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      store.set({ [key]: '' } as Partial<Settings>);
      recording = null;
    } else {
      const combo = comboFrom(e, store.mac);
      if (combo) {
        store.set({ [key]: combo } as Partial<Settings>);
        recording = null;
      }
    }
  }

  const play = (name = s.sound) => api.previewSound(name, s.sound_volume);
</script>

<Drawer title="Settings">
  <section>
    <h3>Sessions</h3>
    <Stepper label="Focus" unit="min" value={s.focus_min} min={1} max={180} step={5} onchange={(v) => store.set({ focus_min: v })} />
    <Stepper label="Short break" unit="min" value={s.short_min} min={1} max={60} onchange={(v) => store.set({ short_min: v })} />
    <Stepper label="Long break" unit="min" value={s.long_min} min={1} max={120} step={5} onchange={(v) => store.set({ long_min: v })} />
    <Stepper label="Rounds before a long break" value={s.rounds} min={1} max={12} onchange={(v) => store.set({ rounds: v })} />
    <Switch label="Start breaks automatically" checked={s.auto_breaks} onchange={(v) => store.set({ auto_breaks: v })} />
    <Switch label="Start focus automatically" checked={s.auto_focus} onchange={(v) => store.set({ auto_focus: v })} />
    {#if store.timer.status !== 'idle'}<p class="quiet note">New lengths apply from the next session.</p>{/if}
  </section>

  <section>
    <h3>When a session ends</h3>
    <Switch label="Show a notification" checked={s.notify} onchange={(v) => store.set({ notify: v })} />
    <div class="sounds" role="radiogroup" aria-label="Sound">
      {#each store.sounds as name (name)}
        <button class={{ on: s.sound === name }} role="radio" aria-checked={s.sound === name} onclick={() => (store.set({ sound: name }), play(name))}>
          <Play size={13} />{soundNames[name] ?? name}
        </button>
      {/each}
    </div>
    <Slider label="Sound volume" value={s.sound_volume} oninput={(v) => store.set({ sound_volume: v })} onchange={() => play()} />
  </section>

  <section>
    <h3>Music on breaks</h3>
    <Choice
      label="Music on breaks"
      hideLabel
      value={s.music_on_break}
      options={[
        { value: 'keep', name: 'Keep playing' },
        { value: 'lower', name: 'Lower' },
        { value: 'pause', name: 'Pause' },
      ]}
      onchange={(v) => store.set({ music_on_break: v })}
    />
  </section>

  <section>
    <h3>App</h3>
    <Switch label="Keep running when the window is closed" checked={s.close_to_tray} onchange={(v) => store.set({ close_to_tray: v })} />
    <Switch label="Shortcuts that work in other apps" checked={s.shortcuts_on} onchange={(v) => store.set({ shortcuts_on: v })} />
    {#if s.shortcuts_on}
      {#each keys as k (k.key)}
        <div class="key">
          <span>{k.name}</span>
          <button
            class="btn"
            onclick={(e) => {
              recording = k.key;
              e.currentTarget.focus();
            }}
            onkeydown={(e) => record(e, k.key)}
            onblur={() => (recording = null)}
          >
            {recording === k.key ? 'Press the keys' : shortcutLabel(s[k.key], store.mac)}
          </button>
        </div>
        {#if store.shortcutErrors.includes(s[k.key])}
          <p class="error note">Another app uses this shortcut. Pick a different one.</p>
        {/if}
      {/each}
      <p class="quiet note">Press Backspace while recording to remove a shortcut.</p>
    {/if}
  </section>

  <section>
    <h3>Keys in this window</h3>
    <dl>
      <dt>Space</dt><dd>Start or pause</dd>
      <dt>S</dt><dd>Skip</dd>
      <dt>R</dt><dd>Reset</dd>
      <dt>F</dt><dd>Fullscreen</dd>
      <dt>M</dt><dd>Mini window</dd>
    </dl>
  </section>
</Drawer>

<style>
  section + section {
    margin-top: var(--s6);
  }

  h3 {
    margin-bottom: var(--s2);
    font-size: 16px;
    font-weight: 650;
  }

  .note {
    padding: 2px 0 6px;
    font-size: 13.5px;
  }

  .sounds {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: var(--s2) 0;
  }

  .sounds button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px 6px 10px;
    border: 1px solid var(--line);
    border-radius: 16px;
    transition: background var(--quick) var(--ease), color var(--quick) var(--ease);
  }

  .sounds button.on {
    border-color: var(--foam);
    background: var(--foam);
    color: var(--deep);
  }

  .key {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
  }

  dl {
    display: grid;
    grid-template-columns: 72px 1fr;
    gap: 6px 0;
    margin: 0;
  }

  dd {
    margin: 0;
    color: var(--mist);
  }
</style>
