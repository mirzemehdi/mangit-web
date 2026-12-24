// A webtoon episode is often one very tall image. Translated whole it would shrink to a thin, blurry page, so it is
// cut into pages first, at blank rows between panels. Same numbers as the phone app (WebtoonStitcher.kt).
const TARGET_RATIO = 2.4;
const MIN_RATIO = 1.2;
const MAX_RATIO = 3.2;
const ROW_STEP = 4;
const PIXEL_STEP = 3;
const FLAT_TOLERANCE = 24;

/** The same chapter with every page that is too tall replaced by its parts. */
export async function cutTallPages(chapter) {
  if (chapter.kind === "pdf") return chapter; // drawn page by page at a fixed height
  const pages = [];
  for (const page of chapter.pages) pages.push(...(await parts(page)));
  return { ...chapter, pages };
}

async function parts(page) {
  const blob = await page.load();
  const { width, height } = await sizeOf(blob);
  if (!width || height <= width * MAX_RATIO) return [page];
  const rows = cutRows(await createImageBitmap(blob));
  return rows.slice(1).map((end, i) => ({
    name: `${page.name} ${i + 1}`,
    load: async () => {
      const bmp = await createImageBitmap(await page.load(), 0, rows[i], width, end - rows[i]);
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      bmp.close();
      return canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    },
  }));
}

// Reads only the size; the picture itself is not decoded for the many pages that are fine as they are.
function sizeOf(blob) {
  return new Promise((resolve) => {
    const img = new Image();
    const done = () => {
      URL.revokeObjectURL(img.src);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onload = img.onerror = done;
    img.src = URL.createObjectURL(blob);
  });
}

/** [0, end of part 1, ..., height] */
function cutRows(bmp) {
  const { width, height } = bmp;
  const max = Math.floor(width * MAX_RATIO);
  const min = Math.floor(width * MIN_RATIO);
  const target = Math.floor(width * TARGET_RATIO);
  const canvas = new OffscreenCanvas(width, max);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const rows = [0];
  for (let top = 0; height - top > max; top = rows.at(-1)) {
    ctx.drawImage(bmp, 0, -top);
    const { data } = ctx.getImageData(0, 0, width, max);
    let best = max;
    for (let row = min; row < max; row += ROW_STEP) {
      if ((best === max || Math.abs(row - target) < Math.abs(best - target)) && isFlat(data, row, width)) best = row;
    }
    rows.push(top + best);
  }
  bmp.close();
  return [...rows, height];
}

function isFlat(data, row, width) {
  const at = row * width * 4;
  for (let x = 0; x < width; x += PIXEL_STEP) {
    const p = at + x * 4;
    if (Math.abs(data[p] - data[at]) + Math.abs(data[p + 1] - data[at + 1]) + Math.abs(data[p + 2] - data[at + 2]) > FLAT_TOLERANCE)
      return false;
  }
  return true;
}
