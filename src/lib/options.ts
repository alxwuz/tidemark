/** A wallpaper's own settings, in the form Wallpaper Engine stores them. */
export interface Option {
  name: string;
  label: string;
  type: 'bool' | 'slider' | 'combo' | 'color' | 'textinput' | 'heading';
  value: unknown;
  min: number;
  max: number;
  step: number;
  choices: { value: string; name: string }[];
  condition: string;
}

type Raw = Record<string, Record<string, unknown>>;

const plain = (text: unknown, fallback: string) => {
  const s = String(text ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  if (s === 'ui_browse_properties_scheme_color') return 'Main colour';
  // Names from Wallpaper Engine's own dictionary, which is not included.
  if (/^ui_\w+$/.test(s)) return s.replace(/^ui_(browse|editor)?_?(properties_)?/, '').replace(/_/g, ' ');
  // Makers draw lines around their headings with dashes and brackets.
  return s.replace(/^[\s\-–—=_*~|[\]•·]{3,}/, '').replace(/[\s\-–—=_*~|[\]•·]{3,}$|\s*\]$/, '').trim() || (/^[^\p{L}\p{N}]*$/u.test(s) ? '' : s) || fallback;
};

export function readOptions(raw: Raw | null): Option[] {
  const list = Object.entries(raw ?? {}).flatMap(([name, p]) => {
    if (!p || typeof p !== 'object') return [];
    const kind = String(p.type ?? '').toLowerCase();
    // Some use an empty text box as a heading too.
    const heading = kind === 'text' || kind === 'group' || (kind === 'textinput' && !p.value && /^\W{3,}/.test(String(p.text ?? '')));
    const type = heading ? 'heading' : kind;
    if (!['bool', 'slider', 'combo', 'color', 'textinput', 'heading'].includes(type)) return [];
    const label = plain(p.text, type === 'heading' ? '' : name);
    if (type === 'heading' && !label) return [];
    const min = Number(p.min ?? 0);
    const max = Number(p.max ?? 100);
    return [
      {
        order: Number(p.order ?? p.index ?? 0),
        option: {
          name,
          label,
          type: type as Option['type'],
          value: p.value,
          min,
          max,
          step: Number(p.step) || (p.fraction ? (max - min) / 100 : 1),
          choices: Array.isArray(p.options)
            ? p.options.map((o: { value: unknown; label: unknown }) => ({ value: String(o.value), name: plain(o.label, String(o.value)) }))
            : [],
          condition: String(p.condition ?? ''),
        },
      },
    ];
  });
  return list.sort((a, b) => a.order - b.order).map((l) => l.option);
}

/**
 * Whether an option applies, from conditions such as `clock.value == true && style.value != 2`.
 * They come from a downloaded file, so they are read here and never run as code.
 */
export function applies(condition: string, values: Record<string, unknown>): boolean {
  if (!condition.trim()) return true;
  const tokens = condition.match(/&&|\|\||[!=]==?|[<>]=?|[()!]|"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|[\w.]+/g) ?? [];
  let at = 0;
  const truthy = (v: unknown) => !!v && v !== 'false' && v !== '0';

  function one(): unknown {
    const t = tokens[at++];
    if (t === undefined) throw new Error('cut short');
    if (t === '!') return !truthy(one());
    if (t === '(') {
      const v = either();
      if (tokens[at++] !== ')') throw new Error('unclosed');
      return v;
    }
    if (/^["']/.test(t)) return t.slice(1, -1);
    if (/^-?\d/.test(t)) return Number(t);
    if (t === 'true' || t === 'false') return t === 'true';
    if (!/^[\w.]+$/.test(t)) throw new Error(`unexpected ${t}`);
    return values[t.replace(/\.value$/, '')];
  }
  function compare(): unknown {
    const a = one();
    const op = tokens[at];
    if (!op || !/^([!=]==?|[<>]=?)$/.test(op)) return a;
    at++;
    const b = one();
    const same = typeof a === 'boolean' || typeof b === 'boolean' ? truthy(a) === truthy(b) : String(a) === String(b);
    if (op[0] === '=') return same;
    if (op[0] === '!') return !same;
    const [x, y] = [Number(a), Number(b)];
    return op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
  }
  function both(): unknown {
    let v = compare();
    while (tokens[at] === '&&') {
      at++;
      const next = compare();
      v = truthy(v) && truthy(next);
    }
    return v;
  }
  function either(): unknown {
    let v = both();
    while (tokens[at] === '||') {
      at++;
      const next = both();
      v = truthy(v) || truthy(next);
    }
    return v;
  }
  try {
    const v = truthy(either());
    return at === tokens.length ? v : true;
  } catch {
    // Better to show an option too many than to lose one.
    return true;
  }
}

/** Colours are stored as "0.5 1 0", each part from 0 to 1. */
export const toHex = (v: unknown) =>
  `#${[0, 1, 2]
    .map((i) => Math.round(Math.min(1, Math.max(0, Number(String(v).split(' ')[i]) || 0)) * 255).toString(16).padStart(2, '0'))
    .join('')}`;

export const fromPicker = (hex: string) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(' ');
