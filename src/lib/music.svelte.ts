import { api, type SavedMusic } from './api';
import { palette, type Palette } from './colour';
import { store } from './store.svelte';
import { errorText, type Track } from './youtube';

const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

/** What is playing. The YouTube player itself lives in Player.svelte. */
class Music {
  track = $state<Track | null>(null);
  now = $state({ state: -1, videoId: '', title: '', author: '', index: 0, count: 0 });
  time = $state({ at: 0, total: 0 });
  problem = $state('');
  /** Set when a song has not started after a while, so the video is shown. */
  stuck = $state(false);
  saved = $state<SavedMusic[]>([]);
  colours = $state<Palette>(palette([159, 220, 200]));
  /** Where the bar is, so other things on the screen can make room. */
  bar = $state<{ x: number; y: number; w: number; h: number } | null>(null);
  frame: HTMLIFrameElement | undefined;

  playing = $derived(this.now.state === PLAYING || this.now.state === BUFFERING);
  inList = $derived(this.now.count > 1);
  savedIndex = $derived(
    this.track ? this.saved.findIndex((m) => m.video_id === this.track!.videoId && m.list_id === this.track!.listId) : -1,
  );
  canStep = $derived(this.inList || (this.saved.length > 1 && this.savedIndex >= 0));
  cover = $derived(this.now.videoId ? `https://i.ytimg.com/vi/${this.now.videoId}/mqdefault.jpg` : '');
  volume = $derived.by(() => {
    const s = store.settings;
    if (!s) return 0;
    return Math.round(s.music_volume * (store.onBreak && s.music_on_break === 'lower' ? 0.3 : 1) * 100);
  });

  /** Why the app paused the music. It resumes once no reason is left. */
  #paused = new Set<string>();
  #waiting = 0;
  /** Whether it should be playing, as far as the user and the app asked. */
  #wanted = false;
  /** When nobody could see the window any more, and how often we pressed play since. */
  #left = 0;
  #tries = 0;

  /** Moves something down (or up) past the bar if they would overlap. */
  clear(x: number, y: number, w: number, h: number, up = false): number {
    const b = this.track ? this.bar : null;
    if (!b || b.x > x + w || b.x + b.w < x || b.y > y + h || b.y + b.h < y) return y;
    return up ? b.y - h - 10 : b.y + b.h + 10;
  }

  get origin() {
    return new URL(store.server.app).origin;
  }

  send(type: string, data: object = {}) {
    this.frame?.contentWindow?.postMessage({ to: 'tidemark-player', type, ...data }, this.origin);
  }

  load(next: Track) {
    this.problem = '';
    this.stuck = false;
    this.now = { state: -1, videoId: next.videoId ?? '', title: '', author: '', index: 0, count: 0 };
    this.time = { at: 0, total: 0 };
    this.track = { ...next };
    this.#paused.clear();
    clearTimeout(this.#waiting);
    this.#waiting = window.setTimeout(() => (this.stuck = this.now.state === -1), 12_000);
    // The first load waits for the player page itself.
    if (this.frame) this.sendLoad();
  }

  sendLoad() {
    if (!this.track) return;
    this.send('volume', { value: this.volume });
    this.send('load', $state.snapshot(this.track));
  }

  stop() {
    clearTimeout(this.#waiting);
    this.track = null;
    this.#wanted = false;
    this.problem = '';
    this.stuck = false;
    this.now = { state: -1, videoId: '', title: '', author: '', index: 0, count: 0 };
  }

  toggle() {
    this.#paused.clear();
    this.#wanted = !this.playing;
    this.send(this.playing ? 'pause' : 'play');
  }

  step(by: 1 | -1) {
    this.problem = '';
    if (this.inList) return this.send(by > 0 ? 'next' : 'previous');
    if (this.savedIndex < 0) return;
    const m = this.saved[(this.savedIndex + by + this.saved.length) % this.saved.length];
    this.load({ videoId: m.video_id, listId: m.list_id });
  }

  hold(reason: string, on: boolean) {
    if (on) {
      if (this.playing || this.#paused.size) {
        this.#paused.add(reason);
        this.#wanted = false;
        this.send('pause');
      }
    } else if (this.#paused.delete(reason) && !this.#paused.size) {
      this.#wanted = true;
      this.send('play');
    }
  }

  /** The window was covered, minimised or closed to the tray, or is back. */
  away(on: boolean) {
    this.#left = on ? Date.now() : 0;
    this.#tries = 0;
  }

  /**
   * YouTube pauses itself when the window goes out of sight. Right after that,
   * press play again. A later pause was the user's, such as with a media key.
   */
  #keepOn() {
    setTimeout(() => {
      if (this.now.state !== PAUSED || !this.#wanted) return;
      if (this.#left && Date.now() - this.#left < 10_000 && this.#tries < 3) {
        this.#tries++;
        this.send('play');
      } else {
        this.#wanted = false;
      }
    }, 400);
  }

  receive(e: MessageEvent) {
    if (e.source !== this.frame?.contentWindow || e.origin !== this.origin || e.data?.from !== 'tidemark-player') return;
    const m = e.data;
    if (m.type === 'time') {
      this.time = { at: m.at, total: m.total };
    } else if (m.type === 'state') {
      if (m.videoId !== this.now.videoId) this.time = { at: 0, total: 0 };
      this.now = { ...m, title: m.title || (m.videoId === this.now.videoId ? this.now.title : '') };
      if (m.state === PLAYING) {
        this.problem = '';
        this.stuck = false;
        // A late answer from before the app paused it does not count.
        if (!this.#paused.size) this.#wanted = true;
      }
      if (m.state === PAUSED) this.#keepOn();
      // A finished single song moves on through the saved list.
      if (m.state === 0 && !this.inList && this.canStep) this.step(1);
    } else if (m.type === 'error') {
      this.problem = errorText(m.code);
    } else if (m.type === 'offline') {
      this.problem = "Can't reach YouTube. Check your internet connection.";
    } else if (m.type === 'blocked') {
      this.problem = 'Press play in the video to start it.';
    }
  }

  async update(work: Promise<SavedMusic[]>) {
    try {
      this.saved = await work;
    } catch (e) {
      store.say(`${e}`);
    }
  }

  toggleSaved() {
    if (!this.track) return;
    if (this.savedIndex >= 0) return this.update(api.deleteMusic(this.saved[this.savedIndex].id));
    const title = this.now.title || 'Untitled';
    return this.update(api.saveMusic(this.track.listId ? `Playlist, ${title}` : title, this.track.videoId, this.track.listId));
  }
}

export const music = new Music();
