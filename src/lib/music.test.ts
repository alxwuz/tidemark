import { beforeEach, expect, test, vi } from 'vitest';

vi.stubGlobal('window', globalThis);
const { music } = await import('./music.svelte');
const { store } = await import('./store.svelte');

const sent: string[] = [];
const contentWindow = { postMessage: (m: { type: string }) => sent.push(m.type) };
const state = (n: number) =>
  music.receive({
    source: contentWindow,
    origin: 'http://localhost:1',
    data: { from: 'tidemark-player', type: 'state', state: n, videoId: 'a', title: 'a', author: '', index: 0, count: 0 },
  } as unknown as MessageEvent);

beforeEach(() => {
  vi.useFakeTimers();
  store.server = { app: 'http://localhost:1/x', web: 'http://localhost:1/y' };
  music.frame = { contentWindow } as unknown as HTMLIFrameElement;
  music.away(false);
  music.load({ videoId: 'a', listId: null });
  state(1);
  sent.length = 0;
});

test('plays on when YouTube pauses because the window went away', () => {
  state(2);
  music.away(true);
  vi.advanceTimersByTime(500);
  expect(sent).toEqual(['play']);
});

test('leaves a pause alone that the user or the app asked for', () => {
  music.toggle();
  state(2);
  music.away(true);
  vi.advanceTimersByTime(500);
  expect(sent).toEqual(['pause']);

  music.toggle();
  state(1);
  sent.length = 0;
  music.hold('break', true);
  state(2);
  vi.advanceTimersByTime(500);
  expect(sent).toEqual(['pause']);
});

test('a pause long after leaving is the user’s, and it gives up in the end', () => {
  music.away(true);
  vi.advanceTimersByTime(11_000);
  state(2);
  vi.advanceTimersByTime(500);
  expect(sent).toEqual([]);

  state(1);
  music.away(true);
  for (let i = 0; i < 5; i++) {
    state(2);
    vi.advanceTimersByTime(500);
  }
  expect(sent).toEqual(['play', 'play', 'play']);
});
