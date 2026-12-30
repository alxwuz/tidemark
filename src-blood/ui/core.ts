// Stands in for Tauri's `invoke` and `listen` when the page runs in the Blood app.
type Native = { key: string; post(text: string): void };
type Waiting = { yes(v: unknown): void; no(e: unknown): void };

const native = (window as unknown as { __tide: Native }).__tide;
const waiting = new Map<number, Waiting>();
const heard = new Map<string, Set<(e: { payload: never }) => void>>();
let last = 0;

export function invoke<T = void>(cmd: string, args: object = {}): Promise<T> {
  return new Promise((yes, no) => {
    const id = ++last;
    waiting.set(id, { yes: yes as (v: unknown) => void, no });
    native.post(JSON.stringify({ key: native.key, id, cmd, args }));
  });
}

export async function listen<T>(name: string, fn: (e: { payload: T }) => void): Promise<() => void> {
  const set = heard.get(name) ?? new Set();
  heard.set(name, set);
  set.add(fn as (e: { payload: never }) => void);
  return () => set.delete(fn as (e: { payload: never }) => void);
}

Object.assign(native, {
  answer(id: number, ok: boolean, value: unknown) {
    const w = waiting.get(id);
    waiting.delete(id);
    if (ok) w?.yes(value);
    else w?.no(value);
  },
  tell(name: string, payload: never) {
    for (const fn of heard.get(name) ?? []) fn({ payload });
  },
});

// Dragging the window by its top edge, on a Mac.
addEventListener('mousedown', (e) => {
  const at = e.target as Element;
  if (e.button === 0 && at.hasAttribute?.('data-tauri-drag-region')) {
    native.post(JSON.stringify({ key: native.key, id: 0, cmd: e.detail > 1 ? 'zoom' : 'drag', args: {} }));
  }
});
