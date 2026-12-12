import { describe, expect, it } from 'vitest';
import { declutterLabels, type LabelBox } from './label-layout';

const box = (id: string, x: number, y: number, w = 100, h = 20): LabelBox => ({ id, x, y, w, h });
const overlaps = (a: LabelBox, b: LabelBox) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 && a.y > b.y - b.h && a.y - a.h < b.y;

describe('declutterLabels', () => {
  it('leaves labels that do not collide where they are', () => {
    const out = declutterLabels([box('a', 0, 100), box('b', 300, 100), box('c', 0, 300)]);
    expect(out.get('a')).toBe(100);
    expect(out.get('b')).toBe(100);
    expect(out.get('c')).toBe(300);
  });

  it('keeps the nearer (lower) label and lifts the one behind it', () => {
    const out = declutterLabels([box('back', 60, 90), box('front', 0, 100)], 3);
    expect(out.get('front')).toBe(100);
    expect(out.get('back')).toBe(100 - 20 - 3);
  });

  it('resolves chains so no two labels overlap', () => {
    const input = Array.from({ length: 12 }, (_, i) => box(`l${i}`, (i % 4) * 40, 200 - i * 4));
    const out = declutterLabels(input);
    const placed = input.map((b) => ({ ...b, y: out.get(b.id)! }));
    for (let i = 0; i < placed.length; i += 1)
      for (let j = i + 1; j < placed.length; j += 1)
        expect(overlaps(placed[i]!, placed[j]!)).toBe(false);
    for (const b of input) expect(out.get(b.id)!).toBeLessThanOrEqual(b.y);
  });
});
