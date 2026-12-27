<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { Bookmark, ListMusic, Pencil, Trash2 } from '@lucide/svelte';
  import { api, type SavedMusic } from '../lib/api';
  import { music } from '../lib/music.svelte';
  import { store } from '../lib/store.svelte';
  import { parseLink, watchUrl } from '../lib/youtube';
  import Choice from './Choice.svelte';
  import Drawer from './Drawer.svelte';
  import Slider from './Slider.svelte';
  import Switch from './Switch.svelte';

  const s = $derived(store.settings);
  let link = $state('');
  let linkProblem = $state('');
  let renaming = $state<number | null>(null);
  const kept = $derived(music.savedIndex >= 0);

  function paste(e: SubmitEvent) {
    e.preventDefault();
    try {
      music.load(parseLink(link));
      link = '';
      linkProblem = '';
    } catch (err) {
      linkProblem = (err as Error).message;
    }
  }

  function rename(e: Event & { currentTarget: HTMLInputElement }, m: SavedMusic) {
    const name = e.currentTarget.value.trim();
    renaming = null;
    if (name && name !== m.name) void music.update(api.renameMusic(m.id, name));
  }

  const openOnYouTube = () =>
    invoke('plugin:opener|open_url', { url: watchUrl({ videoId: music.now.videoId || music.track!.videoId, listId: music.track!.listId }) });
</script>

<Drawer title="Music">
  <form onsubmit={paste}>
    <!-- svelte-ignore a11y_autofocus -->
    <input class="field" autofocus={!music.track} placeholder="Paste a YouTube link" aria-label="YouTube link" bind:value={link} oninput={() => (linkProblem = '')} />
    <button class="btn" disabled={!link.trim()}>Play</button>
  </form>
  {#if linkProblem}<p class="error note" role="alert">{linkProblem}</p>{/if}

  {#if music.track}
    <section class="now">
      {#if music.problem}
        <p role="alert">{music.problem}</p>
        <div class="row">
          <button class="btn" onclick={openOnYouTube}>Open on YouTube</button>
          {#if music.canStep}<button class="btn" onclick={() => music.step(1)}>Play next</button>{/if}
        </div>
      {:else}
        <div class="row">
          <button class="btn save" aria-pressed={kept} onclick={() => music.toggleSaved()}>
            <Bookmark size={16} fill={kept ? 'currentColor' : 'none'} />{kept ? 'Saved' : 'Save this'}
          </button>
          <button class="btn" onclick={() => music.stop()}>Stop</button>
        </div>
      {/if}
      <Slider label="Volume" value={s.music_volume} oninput={(v) => store.set({ music_volume: v })} />
    </section>
  {/if}

  {#if music.saved.length}
    <section>
      <h3>Saved</h3>
      <ul>
        {#each music.saved as m, i (m.id)}
          <li class={{ on: i === music.savedIndex }}>
            {#if renaming === m.id}
              <!-- svelte-ignore a11y_autofocus -->
              <input class="field" autofocus value={m.name} aria-label="Name" maxlength="120" onblur={(e) => rename(e, m)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {:else}
              <button class="pick" onclick={() => music.load({ videoId: m.video_id, listId: m.list_id })}>
                {#if m.video_id}<img src="https://i.ytimg.com/vi/{m.video_id}/mqdefault.jpg" alt="" loading="lazy" />{:else}<span class="art"><ListMusic size={16} /></span>{/if}
                <span>{m.name}</span>
              </button>
              <button class="icon-btn small" aria-label="Rename {m.name}" title="Rename" onclick={() => (renaming = m.id)}><Pencil size={14} /></button>
              <button class="icon-btn small" aria-label="Remove {m.name}" title="Remove" onclick={() => music.update(api.deleteMusic(m.id))}><Trash2 size={14} /></button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section>
    <h3>Music bar</h3>
    <Choice
      label="Style"
      value={s.music_style}
      options={[
        { value: 'pill', name: 'Pill' },
        { value: 'slim', name: 'Slim' },
        { value: 'cover', name: 'Cover' },
        { value: 'clear', name: 'Clear' },
      ]}
      onchange={(music_style) => store.set({ music_style })}
    />
    <Choice
      label="Colour from"
      value={s.music_colour}
      options={[
        { value: 'cover', name: 'Song' },
        { value: 'background', name: 'Background' },
        { value: 'own', name: 'My colour' },
      ]}
      onchange={(music_colour) => store.set({ music_colour })}
    />
    {#if s.music_colour === 'own'}
      <label class="own">My colour <input type="color" value={s.music_own} oninput={(e) => store.set({ music_own: e.currentTarget.value })} /></label>
    {/if}
    <p class="quiet note">Drag the bar to move it. It settles onto edges and corners.</p>
  </section>

  <section>
    <h3>Video</h3>
    <Switch label="Hide video" checked={s.video_hidden} onchange={(on) => (on ? store.hideVideo() : store.set({ video_hidden: false }))} />
    <p class="quiet note">
      Off by default. YouTube's rules say its video must stay visible, so if you hide it, YouTube may stop playing here. It comes back when a song has a problem.
    </p>
  </section>

  <section>
    <h3>On breaks</h3>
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
</Drawer>

<style>
  form,
  .row {
    display: flex;
    gap: var(--s2);
  }

  section {
    margin-top: var(--s5);
  }

  .now {
    margin-top: var(--s4);
  }

  .now .row {
    margin: var(--s2) 0;
  }

  .save {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
  }

  h3 {
    margin-bottom: var(--s2);
    font-size: 16px;
    font-weight: 650;
  }

  .note {
    padding-top: var(--s1);
    font-size: 13.5px;
  }

  .own {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 40px;
  }

  input[type='color'] {
    width: 46px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }

  li {
    display: flex;
    align-items: center;
    margin: 0 calc(var(--s2) * -1);
    padding: 0 var(--s1) 0 0;
    border-radius: 8px;
  }

  li.on {
    background: var(--raised);
  }

  .pick {
    display: flex;
    align-items: center;
    gap: var(--s3);
    flex: 1;
    min-width: 0;
    padding: 7px var(--s2);
    text-align: left;
  }

  .pick > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  img,
  .art {
    display: grid;
    place-items: center;
    flex: none;
    width: 50px;
    height: 28px;
    border-radius: 4px;
    background: var(--deep);
    object-fit: cover;
  }

  li .icon-btn {
    opacity: 0;
  }

  li:hover .icon-btn,
  li .icon-btn:focus-visible {
    opacity: 1;
  }
</style>
