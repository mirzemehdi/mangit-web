// Which pages are in view on a website, for the extension. One page is usually one picture. Webtoons are different:
// a site cuts one long drawing into pictures at any row, even through a bubble. So pictures that touch are joined
// when something is drawn across the seam, and what gets too tall is cut again at blank rows. The same pictures
// always give the same pages, wherever the reader starts, so nobody pays twice after scrolling back.
import { cutRows, flatEdge, MAX_RATIO, TARGET_RATIO } from "./strips.js";

const SHORT_RATIO = 1.4; // pictures flatter than a page are taken together, about one page at a time
const MAX_TOGETHER = 8;
const MAX_JOINS = 3; // in each direction

/**
 * @param images  from content.js "lens/scan": [{ id, key, group, index, ratio, from, to }], in reading order.
 *   from, to: the part in view, 0..1. Pictures out of view have from = to = 0; they are only used for seams.
 * @param read  (image, whole) => { blob, bmp }, or { width, height } when the site keeps the picture from being read.
 *   whole: photograph it then, because its edges must be known
 * @param shoot  (image, y0, y1) => Blob: those rows, photographed from the screen
 * @returns [{ key, pieces, blob }]. pieces: where the page sits on each picture, { id, key, top, height } as
 *   fractions of the picture. blob(): the page's picture.
 */
export async function pagesInView(images, read, shoot) {
  const pages = new Map();
  for (const image of images) {
    if (image.to <= image.from) continue;
    const group = images.filter((i) => i.group === image.group);
    const see = (i) => read(i, group.length > 1 && i.ratio <= MAX_RATIO);
    const picture = await see(image);
    // A neighbour can be not loaded yet: then the page ends here.
    const found = picture.bmp
      ? await joined(image, group, (i) => (i === image ? picture : see(i).catch(() => ({}))))
      : fromScreen(image, picture, shoot);
    for (const page of found) pages.set(page.key, page);
  }
  return [...pages.values()];
}

async function joined(image, group, read) {
  const ratios = group.map((i) => i.ratio).sort((a, b) => a - b);
  const together = Math.min(MAX_TOGETHER, Math.max(1, Math.round(SHORT_RATIO / ratios[ratios.length >> 1])));
  const block = (n) => group.filter((i) => Math.floor(i.index / together) === n);
  const drawnAcross = async (above, below) => {
    if (!above || !below) return false;
    const [a, b] = await Promise.all([read(above), read(below)]);
    return Boolean(a.bmp && b.bmp) && !flatEdge(a.bmp, true) && !flatEdge(b.bmp, false);
  };
  const at = Math.floor(image.index / together);
  const run = block(at);
  for (let n = 1; n <= MAX_JOINS && (await drawnAcross(block(at - n).at(-1), run[0])); n++) run.unshift(...block(at - n));
  for (let n = 1; n <= MAX_JOINS && (await drawnAcross(run.at(-1), block(at + n)[0])); n++) run.push(...block(at + n));

  // The strip: every picture at the width of the first one.
  const parts = [];
  let width = 0;
  let height = 0;
  for (const i of run) {
    const { bmp, blob } = await read(i);
    if (!bmp) continue;
    width ||= bmp.width;
    const h = Math.round((bmp.height * width) / bmp.width);
    parts.push({ image: i, bmp, blob, y: height, h });
    height += h;
  }
  const tall = height > width * MAX_RATIO;
  if (parts.length === 1 && !tall) return [{ key: image.key, pieces: [piece(parts[0], 0, height)], blob: async () => parts[0].blob }];

  const strip = new OffscreenCanvas(width, height);
  const ctx = strip.getContext("2d");
  for (const p of parts) ctx.drawImage(p.bmp, 0, p.y, width, p.h);
  const rows = tall ? cutRows(strip) : [0, height];
  return rows.slice(1).flatMap((end, n) => {
    const start = rows[n];
    const on = parts.filter((p) => p.y < end && p.y + p.h > start);
    const inView = on.some(({ image: i, y, h }) => i.to > i.from && y + i.from * h < end && y + i.to * h > start);
    if (!inView) return [];
    return {
      key: `${on.map((p) => p.image.key).join(" ")}#${start - on[0].y}+${end - start}`,
      pieces: on.map((p) => piece(p, start, end)),
      blob: async () => {
        const canvas = new OffscreenCanvas(width, end - start);
        canvas.getContext("2d").drawImage(strip, 0, -start);
        return canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      },
    };
  });
}

const piece = ({ image, y, h }, start, end) => ({ id: image.id, key: image.key, top: (start - y) / h, height: (end - start) / h });

// The picture can't be read, only seen: nothing is known about its rows before the photo, so a tall one is cut evenly.
function fromScreen(image, { width, height }, shoot) {
  const count = height > width * MAX_RATIO ? Math.ceil(height / (width * TARGET_RATIO)) : 1;
  const step = height / count;
  return Array.from({ length: count }, (_, n) => [Math.round(n * step), Math.round((n + 1) * step)])
    .filter(([start, end]) => image.from * height < end && image.to * height > start)
    .map(([start, end]) => ({
      key: count === 1 ? image.key : `${image.key}#${start}+${end - start}`,
      pieces: [{ id: image.id, key: image.key, top: start / height, height: (end - start) / height }],
      blob: () => shoot(image, start, end),
    }));
}

/** Bubbles of a page (boxes 0..1 of the page) shared out over its pictures (boxes 0..1 of the picture). */
export function bubblesOn(pieces, bubbles) {
  return pieces.map((p) =>
    bubbles
      .map((b) => ({ ...b, box: { ...b.box, y: p.top + b.box.y * p.height, h: b.box.h * p.height } }))
      .filter(({ box }) => box.y + box.h / 2 >= 0 && box.y + box.h / 2 < 1),
  );
}
