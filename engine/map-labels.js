/**
 * Place community names on the map, each right beside its own marker.
 * Pure geometry, so the rule can be tested without a browser.
 */

/** Height of one line of a name on the map in CSS pixels. */
export const LINE_HEIGHT = 12;

const GAP = 2;

const overlaps = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Break a name into two lines of about the same length. */
export function splitName(name) {
  const words = name.split(' ');
  let best = [name];
  let longest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const length = Math.max(lines[0].length, lines[1].length);
    if (length < longest) [best, longest] = [lines, length];
  }
  return best;
}

/**
 * Find room for a name touching its marker (right, left, above or below), on
 * one line or else on two.
 *
 * @param {string} name
 * @param {Function} widthOf - Returns the drawn width of a line of text
 * @param {{x: number, y: number, r: number}} dot - Marker the name belongs to
 * @param {Array<{x: number, y: number, r: number}>} others - All other markers
 * @param {Array<{x: number, y: number, w: number, h: number}>} placed - Names already placed
 * @param {{w: number, h: number}} size - Size of the map picture
 * @returns {{x: number, y: number, w: number, h: number, lines: string[]}|null}
 *   Box and lines of the name, or null when no place beside the marker is free
 */
export function placeName(name, widthOf, dot, others, placed, size) {
  for (const lines of [[name], splitName(name)]) {
    const w = Math.max(...lines.map(widthOf));
    const h = lines.length * LINE_HEIGHT + 2;
    const away = dot.r + GAP;
    const centered = Math.max(0, Math.min(size.w - w, dot.x - w / 2));
    const columns = [centered, dot.x - dot.r, dot.x + dot.r - w];
    const places = [
      [dot.x + away, dot.y - h / 2],
      [dot.x - away - w, dot.y - h / 2],
      ...columns.map(x => [x, dot.y - away - h]),
      ...columns.map(x => [x, dot.y + away]),
    ];
    for (const [x, y] of places) {
      const box = { x, y, w, h, lines };
      if (x < 0 || y < 0 || x + w > size.w || y + h > size.h) continue;
      if (placed.some(other => overlaps(box, other))) continue;
      // A little distance from other markers, so the name can only mean its own
      if (others.some(o => overlaps(box, {
        x: o.x - o.r - GAP, y: o.y - o.r - GAP, w: 2 * (o.r + GAP), h: 2 * (o.r + GAP),
      }))) continue;
      return box;
    }
  }
  return null;
}
