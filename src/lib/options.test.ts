import { expect, test } from 'vitest';
import { applies, fromPicker, readOptions, toHex } from './options';

const values = { clock: true, off: false, style: '2', size: 40 };

test.each([
  ['', true],
  ['clock.value', true],
  ['clock.value == true', true],
  ['!clock.value', false],
  ['off.value', false],
  ['style.value == 2', true],
  ["style.value === '1'", false],
  ['clock.value && style.value != 2', false],
  ['off.value || (size.value > 30 && clock.value)', true],
  ['size.value <= 39', false],
  ['this is (not valid', true],
  ['alert(1)', true],
])('condition %s', (text, want) => {
  expect(applies(text, values)).toBe(want);
});

test('reads, cleans and sorts options', () => {
  const list = readOptions({
    b: { type: 'combo', text: '<b>Time</b> of day', order: 2, value: '1', options: [{ label: 'Real', value: '1' }, { label: 'Night', value: 7 }] },
    a: { type: 'bool', text: 'Clock', order: 1, value: true },
    c: { type: 'file', text: 'Picture', order: 3 },
    d: { type: 'text', text: '<hr>', order: 4 },
  });
  expect(list.map((o) => o.name)).toEqual(['a', 'b']);
  expect(list[1].label).toBe('Time of day');
  expect(list[1].choices[1]).toEqual({ value: '7', name: 'Night' });
});

test('colours go to the picker and back', () => {
  expect(toHex('1 0.5 0')).toBe('#ff8000');
  expect(toHex(fromPicker('#3366cc'))).toBe('#3366cc');
});
