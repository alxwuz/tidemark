import { listen } from '@tauri-apps/api/event';
import { api, type FoundWallpaper, type Imported, type Mode, type Settings, type Snapshot, type Task } from './api';

export type Panel = 'tasks' | 'backgrounds' | 'stats' | 'music' | 'settings' | null;

class Store {
  timer = $state<Snapshot>(null!);
  settings = $state<Settings>(null!);
  shortcutErrors = $state<string[]>([]);
  tasks = $state<Task[]>([]);
  imported = $state<Imported[]>([]);
  mode = $state<Mode>('normal');
  visible = $state(true);
  panel = $state<Panel>(null);
  /** Which background the gallery is editing, so the scene behind shows it. */
  editing = $state<'focus' | 'break' | null>(null);
  notice = $state('');
  systemCalm = $state(false);
  /** Goes up when a session ends, so stats and tasks know to reload. */
  ended = $state(0);
  /** Wallpaper Engine projects waiting to be picked in the gallery. */
  found = $state<FoundWallpaper[] | null>(null);
  server = { app: '', web: '' };
  sounds: string[] = [];
  mac = $state(false);

  calm = $derived(
    this.settings?.motion === 'reduced' || (this.settings?.motion === 'system' && this.systemCalm),
  );
  /** On macOS the background runs under the window buttons, so things at the top start lower. */
  inset = $derived(this.mac && this.mode !== 'focus' ? 22 : 0);
  onBreak = $derived(!!this.timer && this.timer.phase !== 'focus');
  activeTask = $derived(this.tasks.find((t) => t.id === this.timer?.active_task));

  #saving = 0;
  #noticeTimer = 0;

  /** Shows the change at once and saves shortly after, so sliders stay smooth. */
  set(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    clearTimeout(this.#saving);
    this.#saving = window.setTimeout(async () => {
      try {
        const saved = await api.saveSettings($state.snapshot(this.settings) as Settings);
        this.shortcutErrors = saved.shortcut_errors;
      } catch (e) {
        this.say(`Settings were not saved: ${e}`);
      }
    }, 150);
  }

  say(text: string) {
    this.notice = text;
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = window.setTimeout(() => (this.notice = ''), 6000);
  }

  hideVideo() {
    this.set({ video_hidden: true });
    this.say('Video hidden. To bring it back, open Music and turn off Hide video.');
  }

  async setMode(mode: Mode) {
    try {
      this.mode = await api.setMode(mode);
    } catch (e) {
      this.say(`${e}`);
    }
  }

  toggleMode(mode: Mode) {
    return this.setMode(this.mode === mode ? 'normal' : mode);
  }

  togglePanel(panel: Panel) {
    this.panel = this.panel === panel ? null : panel;
  }
}

export const store = new Store();

export async function start() {
  const boot = await api.boot();
  store.timer = boot.timer;
  store.settings = boot.settings;
  store.shortcutErrors = boot.shortcut_errors;
  store.server = boot.server;
  store.sounds = boot.sounds;
  store.mac = boot.mac;

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  store.systemCalm = calm.matches;
  calm.addEventListener('change', () => (store.systemCalm = calm.matches));

  let shown = true;
  const updateVisible = () => (store.visible = shown && !document.hidden);
  document.addEventListener('visibilitychange', updateVisible);

  const reloadTasks = async () => (store.tasks = await api.tasks());
  const reloadBackgrounds = async () => (store.imported = await api.backgrounds());

  await Promise.all([
    listen<Snapshot>('timer', (e) => (store.timer = e.payload)),
    listen<Mode>('mode', (e) => (store.mode = e.payload)),
    listen<boolean>('visible', (e) => {
      shown = e.payload;
      updateVisible();
    }),
    listen('session-ended', () => {
      store.ended++;
      void reloadTasks();
    }),
    listen('backgrounds-changed', reloadBackgrounds),
    listen<{ Ok?: number | null; Err?: string }>('dropped', (e) => {
      if (e.payload.Err) store.say(e.payload.Err);
      else if (e.payload.Ok) {
        store.set({ focus_bg: `file:${e.payload.Ok}` });
        store.say('Background added');
      }
    }),
    listen<FoundWallpaper[]>('wallpapers-found', (e) => {
      store.found = e.payload;
      store.panel = 'backgrounds';
    }),
    reloadTasks(),
    reloadBackgrounds(),
  ]);
}
