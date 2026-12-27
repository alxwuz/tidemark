/** Colour for the music bar: one source colour in, a readable set out. */

export type RGB = [number, number, number];

export interface Palette {
  bar: string;
  text: string;
  soft: string;
  /** Previous and next. */
  button: string;
  icon: string;
  /** Play and pause, the brightest part. */
  main: string;
  track: string;
}

const linear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** OKLCH: lightness, colourfulness and hue, spaced the way eyes see them. */
export function toLch([r, g, b]: RGB): [number, number, number] {
  const [x, y, z] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}

function toRgb(L: number, C: number, h: number): RGB {
  const [A, B] = [C * Math.cos(h), C * Math.sin(h)];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Lowers the colourfulness until the screen can show it. */
function fit(L: number, C: number, h: number): RGB {
  for (let c = C; ; c -= 0.005) {
    const rgb = toRgb(L, Math.max(c, 0), h);
    if (c <= 0 || rgb.every((v) => v >= -0.5 && v <= 255.5)) return rgb.map((v) => Math.min(255, Math.max(0, Math.round(v)))) as RGB;
  }
}

export function contrast(a: RGB, b: RGB): number {
  const light = ([r, g, c]: RGB) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(c);
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export const css = (c: RGB) => `rgb(${c.join(' ')})`;

/** Every part keeps the source's hue. Only lightness differs, so text always reads. */
export function shades(source: RGB) {
  const [, C, h] = toLch(source);
  const grey = C < 0.025;
  const c = (most: number) => (grey ? C : Math.min(most, Math.max(C * 1.25, most * 0.55)));
  return {
    bar: fit(0.87, c(0.19), h),
    text: fit(0.26, c(0.06), h),
    soft: fit(0.4, c(0.08), h),
    button: fit(0.42, c(0.09), h),
    icon: fit(0.93, c(0.09), h),
    main: fit(0.96, c(0.08), h),
    track: fit(0.74, c(0.15), h),
  };
}

export function palette(source: RGB): Palette {
  return Object.fromEntries(Object.entries(shades(source)).map(([k, v]) => [k, css(v)])) as unknown as Palette;
}

/** The colour a picture is remembered by: common and colourful, not just average. */
export function mainColour(pixels: Uint8ClampedArray): RGB {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, sum: [0, 0, 0] }));
  const all = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb: RGB = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [L, C, h] = toLch(rgb);
    rgb.forEach((v, k) => (all[k] += v));
    count++;
    if (L < 0.12 || C < 0.03) continue;
    const weight = C * C * (0.4 + L);
    const bin = bins[Math.floor(((h + Math.PI) / (2 * Math.PI)) * 23.999)];
    bin.weight += weight;
    rgb.forEach((v, k) => (bin.sum[k] += v * weight));
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (best.weight < count * 0.0002) return all.map((v) => v / Math.max(count, 1)) as RGB;
  return best.sum.map((v) => v / best.weight) as RGB;
}

/** Reads the main colour of a picture from another address that allows it. */
export function colourOf(url: string): Promise<RGB> {
  return new Promise((done, fail) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 24;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, 32, 24);
      try {
        done(mainColour(g.getImageData(0, 0, 32, 24).data));
      } catch (e) {
        fail(e);
      }
    };
    img.onerror = () => fail(new Error('picture not available'));
    img.src = url;
  });
}

export const fromHex = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0) as RGB;
