import { expect, test } from 'vitest';
import { contrast, mainColour, shades, type RGB } from './colour';

const samples: RGB[] = [
  [225, 245, 30], [255, 0, 0], [0, 0, 255], [0, 255, 0], [255, 255, 255], [0, 0, 0],
  [120, 120, 120], [255, 0, 255], [0, 255, 255], [90, 40, 10], [20, 30, 80], [250, 210, 190],
];

test.each(samples)('text and icons stay readable for %i %i %i', (...c) => {
  const s = shades(c as RGB);
  expect(contrast(s.bar, s.text)).toBeGreaterThan(7);
  expect(contrast(s.bar, s.soft)).toBeGreaterThan(4.5);
  expect(contrast(s.button, s.icon)).toBeGreaterThan(4.5);
  expect(contrast(s.main, s.text)).toBeGreaterThan(7);
});

test('picks the colour that stands out, not the grey around it', () => {
  const px: number[] = [];
  for (let i = 0; i < 100; i++) px.push(...(i < 80 ? [40, 40, 42, 255] : [220, 40, 30, 255]));
  const [r, g, b] = mainColour(new Uint8ClampedArray(px));
  expect(r).toBeGreaterThan(180);
  expect(Math.max(g, b)).toBeLessThan(80);
});
