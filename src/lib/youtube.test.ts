import { expect, test } from 'vitest';
import { parseLink, watchUrl } from './youtube';

const V = 'dQw4w9WgXcQ';
const L = 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf';

test.each([
  [`https://www.youtube.com/watch?v=${V}`, V, null],
  [`https://www.youtube.com/watch?v=${V}&list=${L}&index=3`, V, L],
  [`https://youtu.be/${V}?si=abc&t=10`, V, null],
  [`youtube.com/shorts/${V}`, V, null],
  [`https://www.youtube.com/live/${V}`, V, null],
  [`https://music.youtube.com/watch?v=${V}&si=x`, V, null],
  [`https://music.youtube.com/playlist?list=${L}`, null, L],
  [`https://music.youtube.com/browse/VL${L}`, null, L],
  [`https://music.youtube.com/playlist?list=RDCLAK5uy_abc`, null, 'RDCLAK5uy_abc'],
  [`https://www.youtube.com/watch?v=${V}&list=RD${V}&start_radio=1`, V, null],
  [`  https://www.youtube.com/playlist?list=${L}  `, null, L],
])('%s', (link, videoId, listId) => {
  expect(parseLink(link)).toEqual({ videoId, listId });
});

test.each([
  '',
  'hello there',
  'https://vimeo.com/1234',
  `https://youtube.com.evil.example/watch?v=${V}`,
  'https://www.youtube.com/',
  'https://www.youtube.com/watch?v=short',
  'https://www.youtube.com/playlist?list=WL',
  `https://www.youtube.com/playlist?list=RD${V}`,
])('rejects %s', (link) => {
  expect(() => parseLink(link)).toThrow();
});

test('watch links round-trip', () => {
  const track = { videoId: V, listId: L };
  expect(parseLink(watchUrl(track))).toEqual(track);
});
