/** A label's screen box, anchored at its bottom-centre (where it points at its 3D anchor). */
export interface LabelBox {
  id: string;
  /** Horizontal centre, px. */
  x: number;
  /** Bottom edge, px (screen y grows downward). */
  y: number;
  w: number;
  h: number;
}

/**
 * Lifts labels that would overlap so every one stays readable. Labels lower on screen are
 * nearer the camera and keep their place; each label further back moves up just past any
 * already-placed label it would collide with. Returns the adjusted bottom edge per id.
 */
export function declutterLabels(boxes: readonly LabelBox[], gap = 3): Map<string, number> {
  const order = [...boxes].sort((a, b) => b.y - a.y || a.x - b.x);
  const placed: LabelBox[] = [];
  const result = new Map<string, number>();
  for (const box of order) {
    let y = box.y;
    // Each lift clears one blocker; a label can be lifted at most once per placed label.
    for (let guard = 0; guard <= placed.length; guard += 1) {
      const blocker = placed.find(
        (p) =>
          Math.abs(p.x - box.x) < (p.w + box.w) / 2 + gap &&
          y > p.y - p.h - gap &&
          y - box.h < p.y + gap,
      );
      if (!blocker) break;
      y = blocker.y - blocker.h - gap;
    }
    placed.push({ ...box, y });
    result.set(box.id, y);
  }
  return result;
}
