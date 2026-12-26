import { expect, test } from 'vitest';
import { Pacer } from './renderer';

function framesPerSecond(display: number, cap: number) {
  const pacer = new Pacer();
  let drawn = 0;
  for (let i = 0; i < display * 10; i++) {
    const jitter = ((i * 7) % 5) * 0.2 - 0.4;
    if (pacer.due(5000 + (i * 1000) / display + jitter, cap)) drawn++;
  }
  return drawn / 10;
}

test.each([
  [60, 30, 30],
  [60, 60, 60],
  [144, 30, 30],
  [144, 60, 60],
  [144, 0, 144],
  [50, 60, 50],
])('%i Hz display capped at %i draws %i frames', (display, cap, want) => {
  expect(framesPerSecond(display, cap)).toBeCloseTo(want, 0);
});
