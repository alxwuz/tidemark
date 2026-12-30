import type { Imported, Settings, Tuning } from './api';
import type { RGB } from './colour';
import { scenes } from './scenes';

export const DEFAULT_TUNING: Tuning = { brightness: 1, blur: 0, speed: 1 };

export type Background =
  | { type: 'scene'; key: string; scene: string; name: string }
  | { type: 'video' | 'image' | 'web'; key: string; id: number; name: string; file: string; animated: boolean; clicks: boolean };

export function allBackgrounds(imported: Imported[]): Background[] {
  return [
    ...scenes.map((s) => ({ type: 'scene' as const, key: `scene:${s.id}`, scene: s.id, name: s.name })),
    ...imported.map((i) => ({
      type: i.kind,
      key: `file:${i.id}`,
      id: i.id,
      name: i.name,
      file: i.file,
      clicks: i.clicks,
      animated: i.kind !== 'image' || /\.(gif|webp|avif)$/.test(i.file),
    })),
  ];
}

/** Where the music bar finds a colour that suits a background. */
export function colourSource(bg: Background, server: string): RGB | string {
  if (bg.type === 'scene') return SCENE_COLOURS[bg.scene] ?? [159, 220, 200];
  if (bg.type === 'web') return `${server}/preview/${bg.id}`;
  return bg.type === 'image' ? `${server}/media/${bg.id}` : [159, 220, 200];
}

const SCENE_COLOURS: Record<string, RGB> = {
  ocean: [232, 140, 72],
  rain: [214, 150, 84],
  aurora: [52, 208, 140],
  starfield: [120, 176, 224],
  fog: [178, 172, 150],
  lofi: [214, 92, 52],
};

/** The chosen background, or the first scene if an imported file is gone. */
export function pick(all: Background[], settings: Settings, slot: 'focus' | 'break'): Background {
  const key = (slot === 'break' && settings.break_bg) || settings.focus_bg;
  return all.find((b) => b.key === key) ?? all[0];
}
