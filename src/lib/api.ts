import { invoke } from '@tauri-apps/api/core';

export type Phase = 'focus' | 'short_break' | 'long_break';
export type Mode = 'normal' | 'focus';

export interface Snapshot {
  phase: Phase;
  status: 'idle' | 'running' | 'paused';
  remaining_ms: number;
  duration_ms: number;
  ends_at: number | null;
  round: number;
  rounds: number;
  done: number;
  active_task: number | null;
}

export interface Tuning {
  brightness: number;
  blur: number;
  speed: number;
}

export interface Settings {
  focus_min: number;
  short_min: number;
  long_min: number;
  rounds: number;
  auto_breaks: boolean;
  auto_focus: boolean;
  notify: boolean;
  sound: string;
  sound_volume: number;
  close_to_tray: boolean;
  shortcuts_on: boolean;
  shortcut_toggle: string;
  shortcut_skip: string;
  focus_bg: string;
  break_bg: string | null;
  tuning: Record<string, Tuning>;
  options: Record<string, Record<string, unknown>>;
  water: number;
  shade: number;
  wallpaper_sound: boolean;
  wallpaper_volume: number;
  wallpaper_clicks: boolean;
  tasks_on_screen: boolean;
  fps_cap: number;
  motion: 'system' | 'full' | 'reduced';
  music_style: 'pill' | 'slim' | 'cover' | 'clear';
  music_colour: 'cover' | 'background' | 'own';
  music_own: string;
  video_corner: 'top-right' | 'top-left' | 'bottom-right';
  video_hidden: boolean;
  music_volume: number;
  music_on_break: 'keep' | 'lower' | 'pause';
  music_x: number;
  music_y: number;
}

export interface Task {
  id: number;
  title: string;
  done: boolean;
  pomodoros: number;
}

export interface Imported {
  id: number;
  name: string;
  file: string;
  kind: 'video' | 'image' | 'web';
  clicks: boolean;
}

export interface FoundWallpaper {
  title: string;
  kind: 'video' | 'web' | 'scene' | null;
  problem: string | null;
}

export interface SavedMusic {
  id: number;
  name: string;
  video_id: string | null;
  list_id: string | null;
}

export interface Stats {
  days: { date: string; pomodoros: number; minutes: number }[];
  streak: number;
}

export interface Boot {
  timer: Snapshot;
  settings: Settings;
  shortcut_errors: string[];
  server: { app: string; web: string };
  sounds: string[];
  mac: boolean;
}

export const api = {
  boot: () => invoke<Boot>('boot'),
  toggle: () => invoke('timer_toggle'),
  skip: () => invoke('timer_skip'),
  reset: () => invoke('timer_reset'),
  saveSettings: (settings: Settings) =>
    invoke<{ settings: Settings; shortcut_errors: string[] }>('save_settings', { settings }),
  previewSound: (name: string, volume: number) => invoke('preview_sound', { name, volume }),
  tasks: () => invoke<Task[]>('tasks'),
  addTask: (title: string) => invoke<Task[]>('add_task', { title }),
  setTask: (t: Task) => invoke<Task[]>('set_task', { id: t.id, title: t.title, done: t.done }),
  deleteTask: (id: number) => invoke<Task[]>('delete_task', { id }),
  chooseTask: (id: number | null) => invoke('choose_task', { id }),
  stats: () => invoke<Stats>('stats'),
  backgrounds: () => invoke<Imported[]>('backgrounds'),
  importBackgrounds: () => invoke<number | null>('import_backgrounds'),
  findWallpapers: (zip: boolean) => invoke<FoundWallpaper[] | null>('find_wallpapers', { zip }),
  addWallpaper: (index: number) => invoke<number>('add_wallpaper', { index }),
  wallpaperOptions: (id: number) => invoke<Record<string, Record<string, unknown>> | null>('wallpaper_options', { id }),
  assetsFolder: () => invoke<string | null>('assets_folder'),
  chooseAssets: () => invoke<string | null>('choose_assets'),
  deleteBackground: (id: number) => invoke<Imported[]>('delete_background', { id }),
  music: () => invoke<SavedMusic[]>('music'),
  saveMusic: (name: string, videoId: string | null, listId: string | null) =>
    invoke<SavedMusic[]>('save_music', { name, videoId, listId }),
  renameMusic: (id: number, name: string) => invoke<SavedMusic[]>('rename_music', { id, name }),
  deleteMusic: (id: number) => invoke<SavedMusic[]>('delete_music', { id }),
  setMode: (mode: Mode) => invoke<Mode>('set_mode', { mode }),
};
