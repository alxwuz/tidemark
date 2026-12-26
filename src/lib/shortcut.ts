/** Turns a key press into the text form Rust registers, or null if not usable yet. */
export function comboFrom(e: KeyboardEvent, mac: boolean): string | null {
  const code = e.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1\d|2[0-4])$/.test(code) || /^(Space|Arrow(Up|Down|Left|Right))$/.test(code)) key = code;
  if (!key) return null;

  const mods: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push('CmdOrCtrl');
  if (mac && e.ctrlKey) mods.push('Ctrl');
  if (!mac && e.metaKey) mods.push('Super');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  // A bare key, or Shift with a letter, would break typing in every other app.
  const strong = mods.some((m) => m !== 'Shift');
  if (!strong && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join('+');
}
