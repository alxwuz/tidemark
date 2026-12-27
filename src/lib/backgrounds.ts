import type { Imported, Settings, Tuning } from './api';
import { scenes } from './scenes';

export const DEFAULT_TUNING: Tuning = { dim: 0.1, blur: 0, speed: 1 };

export type Background =
  | { type: 'scene'; key: string; scene: string; name: string }
  | { type: 'video' | 'image' | 'web'; key: string; id: number; name: string; file: string; animated: boolean };

export function allBackgrounds(imported: Imported[]): Background[] {
  return [
    ...scenes.map((s) => ({ type: 'scene' as const, key: `scene:${s.id}`, scene: s.id, name: s.name })),
    ...imported.map((i) => ({
      type: i.kind,
      key: `file:${i.id}`,
      id: i.id,
      name: i.name,
      file: i.file,
      animated: i.kind !== 'image' || /\.(gif|webp|avif)$/.test(i.file),
    })),
  ];
}

/** The chosen background, or the first scene if an imported file is gone. */
export function pick(all: Background[], settings: Settings, slot: 'focus' | 'break'): Background {
  const key = (slot === 'break' && settings.break_bg) || settings.focus_bg;
  return all.find((b) => b.key === key) ?? all[0];
}
