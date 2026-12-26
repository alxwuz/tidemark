import type { Phase } from './api';

export const phaseName: Record<Phase, string> = {
  focus: 'Focus',
  short_break: 'Short break',
  long_break: 'Long break',
};

/** Rounded up, the same way as the tray, so both always show the same second. */
export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function timeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function minutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "CmdOrCtrl+Alt+S" as people know it on their system. */
export function shortcutLabel(combo: string, mac: boolean): string {
  if (!combo) return 'None';
  const names: Record<string, string> = mac
    ? { CmdOrCtrl: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { CmdOrCtrl: 'Ctrl', Super: 'Win' };
  const parts = combo.split('+').map((k) => names[k] ?? k);
  return parts.join(mac ? ' ' : ' + ');
}
