// Injected into the page on demand. Finds manga pictures in view, hands them to the side panel, and draws finished
// pages in our own layer right above the site's picture. The site's picture itself is never changed.
//
// Everything drawn belongs to a picture address, not to a place on the screen: when a reader turns the page, the old
// translation goes away with the old picture, and an answer that comes late waits until its picture is back.

import { refitLayer, renderBubbles, setPinyinLoader, setShowPinyin } from "./lib/overlay.js";

(() => {
  if (window.__mangitLens3) return;
  window.__mangitLens3 = true;

  // Lettering font for on-device bubbles, loaded from the extension.
  const letter = new FontFace("MangitLensLetter", `url(${chrome.runtime.getURL("fonts/baloo-2-latin-700-normal.woff2")})`, { weight: "700" });
  letter
    .load()
    .then((f) => {
      document.fonts.add(f);
      for (const layer of layers.values()) refitLayer(layer);
    })
    .catch(() => {});

  const MIN_SIDE = 160;
  const MIN_SEEN = 96; // px of a picture that must be on screen
  const NEIGHBOURS = 32; // pictures around the ones in view that are reported for joining strips
  const MAX_DRAWN = 60; // finished pages kept for turning back
  const drawn = new Map(); // picture key -> Map(page -> { top, height, url, bubbles, final: "mangit", "device" or "" })
  const layers = new Map(); // element -> its layer
  let nextId = 1;
  let showOriginal = false;

  setPinyinLoader(() => import(chrome.runtime.getURL("pinyin.js")).then((m) => m.pinyin));
  chrome.storage.local.get("showPinyin").then((s) => setShowPinyin(s.showPinyin !== false)).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.showPinyin) setShowPinyin(changes.showPinyin.newValue !== false);
  });

  // ---------------------------------------------------------------- pictures on the page

  const pictures = () => [...document.querySelectorAll("img, canvas")];
  const byId = (id) => document.querySelector(`[data-lens-id="${id}"]`);

  function sourceOf(img) {
    const shown = img.currentSrc || img.src;
    if (img.naturalWidth >= 50) return shown;
    // Not loaded yet: many sites keep the real address next to a tiny stand-in.
    const later = img.dataset.url || img.dataset.src || img.dataset.original || img.dataset.lazySrc;
    try {
      return later ? new URL(later, location.href).href : img.complete ? "" : shown;
    } catch {
      return "";
    }
  }

  function keyOf(el) {
    if (el instanceof HTMLImageElement) return sourceOf(el);
    // A canvas has no address, and readers draw every page on the same one: tell pages apart by a tiny copy.
    let look = "";
    try {
      const ctx = new OffscreenCanvas(16, 16).getContext("2d", { willReadFrequently: true });
      ctx.drawImage(el, 0, 0, 16, 16);
      look = ctx.getImageData(0, 0, 16, 16).data.reduce((h, v) => (h * 31 + v) | 0, 7).toString(36);
    } catch {} // may be shown but not read
    return `canvas:${location.href}:${el.width}x${el.height}:${look}`;
  }

  // Where the picture is inside its element: "object-fit: contain" leaves empty bars around it.
  function boxOf(el) {
    const r = el.getBoundingClientRect();
    const w = el.naturalWidth || el.width;
    const h = el.naturalHeight || el.height;
    const fit = getComputedStyle(el).objectFit;
    if (!w || !h || !r.width || !["contain", "scale-down"].includes(fit)) return { x: r.left, y: r.top, w: r.width, h: r.height };
    const k = Math.min(r.width / w, r.height / h, fit === "scale-down" ? 1 : Infinity);
    return { x: r.left + (r.width - w * k) / 2, y: r.top + (r.height - h * k) / 2, w: w * k, h: h * k };
  }

  function scan(minWidth = 0) {
    const vw = innerWidth;
    const vh = innerHeight;
    const all = pictures()
      .map((el) => ({ el, box: boxOf(el) }))
      .filter(({ el, box }) => box.w >= MIN_SIDE && box.h >= 40 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    const seen = ({ box }) => ({
      w: Math.min(vw, box.x + box.w) - Math.max(0, box.x),
      h: Math.min(vh, box.y + box.h) - Math.max(0, box.y),
    });
    const inView = all.filter((p) => {
      const s = seen(p);
      return p.box.h >= Math.min(MIN_SIDE, p.box.w * 0.2) && s.w >= MIN_SEEN && s.h >= Math.min(MIN_SEEN, p.box.h * 0.9);
    });
    // Pages are the widest pictures; covers, avatars and ads next to them are not pages.
    const widest = Math.max(0, ...inView.map((p) => p.box.w));
    const isPage = (p) => p.box.w >= Math.max(widest * 0.5, minWidth);
    const wanted = new Set(inView.filter(isPage));

    const out = [];
    let group = 0;
    let index = 0;
    let last = null;
    for (const p of all.filter(isPage)) {
      const key = keyOf(p.el);
      if (!key) continue;
      const touches = last && Math.abs(last.box.x - p.box.x) <= 2 && Math.abs(last.box.w - p.box.w) <= 2 && Math.abs(last.box.y + last.box.h - p.box.y) <= 2;
      if (touches) index++;
      else [group, index] = [group + 1, 0];
      last = p;
      p.el.dataset.lensId ||= String(nextId++);
      const on = wanted.has(p);
      out.push({
        id: p.el.dataset.lensId, key, group, index, ratio: p.box.h / p.box.w,
        from: on ? Math.max(0, -p.box.y / p.box.h) : 0,
        to: on ? Math.min(1, (vh - p.box.y) / p.box.h) : 0,
      });
    }
    const first = out.findIndex((i) => i.to);
    const end = out.findLastIndex((i) => i.to);
    return { images: first < 0 ? [] : out.slice(Math.max(0, first - NEIGHBOURS), end + 1 + NEIGHBOURS), title: document.title };
  }

  // The original picture. Asking from inside the page keeps the site's own address on the request; some sites
  // refuse it otherwise. { data } or, when it can only be seen, { width, height }.
  async function read(id, key) {
    const el = byId(id);
    if (!el || keyOf(el) !== key) return { gone: true };
    if (el instanceof HTMLImageElement) {
      for (const cache of ["default", "no-store"]) {
        try {
          const res = await fetch(key, { cache });
          const blob = res.ok && (await res.blob());
          if (blob && !/^text\//.test(blob.type)) return { data: await toDataUrl(blob), width: el.naturalWidth, height: el.naturalHeight };
        } catch {}
      }
    }
    const width = el.naturalWidth || el.width;
    const height = el.naturalHeight || el.height;
    if (width < 50) return { gone: true };
    try {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d").drawImage(el, 0, 0, width, height);
      return { data: await toDataUrl(await canvas.convertToBlob({ type: "image/png" })), width, height };
    } catch {
      return { width, height };
    }
  }

  const toDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

  // Shows rows of the picture alone on the screen, pixel for pixel, for the panel's photo. This also hides our own
  // layer and the site's menus. Answers how many rows fit.
  let cover = null;
  async function stage({ id, key, y0, y1 }) {
    const el = byId(id);
    if (!el || keyOf(el) !== key) return { gone: true };
    const width = el.naturalWidth || el.width;
    const scale = Math.min(1, (innerWidth * devicePixelRatio) / width);
    const rows = Math.min(y1 - y0, Math.floor((innerHeight * devicePixelRatio) / scale));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(rows * scale);
    canvas.style.cssText = `all:initial;position:absolute;left:0;top:0;width:${canvas.width / devicePixelRatio}px;height:${canvas.height / devicePixelRatio}px`;
    canvas.getContext("2d").drawImage(el, 0, y0, width, rows, 0, 0, canvas.width, canvas.height);
    if (!cover) {
      cover = document.createElement("div");
      cover.className = "mangit-lens-cover";
      cover.popover = "manual"; // above everything, also in full screen
      document.documentElement.append(cover);
      cover.showPopover();
    }
    cover.replaceChildren(canvas);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { rows, scale, w: canvas.width, h: canvas.height, screenW: innerWidth * devicePixelRatio };
  }
  function unstage() {
    cover?.remove();
    cover = null;
  }

  // ---------------------------------------------------------------- drawing

  function show({ page, pieces, image, bubbles, final }) {
    let picture = null;
    if (image) {
      const [head, body] = image.split(",");
      picture = new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: head.slice(5, head.indexOf(";")) });
    }
    pieces.forEach((p, i) => {
      const parts = drawn.get(p.key) ?? new Map();
      drawn.delete(p.key); // newest last
      drawn.set(p.key, parts);
      for (const [old, o] of parts) {
        const shared = Math.min(o.top + o.height, p.top + p.height) - Math.max(o.top, p.top);
        if (old === page || shared > 0.02 * Math.min(o.height, p.height)) forget(parts, old); // another language, or cut elsewhere
      }
      parts.set(page, { top: p.top, height: p.height, url: picture && URL.createObjectURL(picture), bubbles: bubbles[i], final });
      for (const [el, layer] of layers) if (layer.dataset.key === p.key) layer.dataset.key = "";
    });
    for (const [key, parts] of drawn) {
      if (drawn.size <= MAX_DRAWN) break;
      for (const old of parts.keys()) forget(parts, old);
      drawn.delete(key);
    }
    sync();
  }

  function forget(parts, page) {
    const url = parts.get(page)?.url;
    if (url) URL.revokeObjectURL(url);
    return parts.delete(page);
  }

  function drop(page) {
    for (const [key, parts] of drawn) {
      if (!forget(parts, page)) continue;
      if (!parts.size) drawn.delete(key);
      for (const layer of layers.values()) if (layer.dataset.key === key) layer.dataset.key = "";
    }
    sync();
  }

  // Makes the layers match what is on the page now. Changes nothing when nothing changed.
  function sync() {
    for (const [el, layer] of layers) {
      if (el.isConnected && drawn.has(keyOf(el))) continue;
      layer.remove();
      layers.delete(el);
    }
    if (!drawn.size) return;
    for (const el of pictures()) {
      const key = keyOf(el);
      if (!key || !drawn.has(key) || el.getBoundingClientRect().width < MIN_SIDE) continue;
      let layer = layers.get(el);
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "mangit-lens-layer mangit-lens-on-page";
        layers.set(el, layer);
      }
      place(el, layer);
      if (layer.dataset.key !== key) paint(layer, key);
    }
  }

  // Next to the picture and not at the end of the page: it then scrolls, clips and stacks like the picture does.
  function place(el, layer) {
    const beside = el.closest("picture") ?? el;
    if (layer.previousSibling !== beside) beside.after(layer);
    layer.classList.toggle("mangit-lens-hidden", showOriginal);
    if (showOriginal) return;
    const want = boxOf(el);
    const now = layer.getBoundingClientRect();
    const zoom = layer.offsetWidth ? now.width / layer.offsetWidth : 1;
    const near = (a, b) => Math.abs(a - b) < 0.5;
    if (near(now.left, want.x) && near(now.top, want.y) && near(now.width, want.w) && near(now.height, want.h)) return;
    const px = (v) => `${v}px`;
    layer.style.left = px((parseFloat(layer.style.left) || 0) + (want.x - now.left) / zoom);
    layer.style.top = px((parseFloat(layer.style.top) || 0) + (want.y - now.top) / zoom);
    const resized = !near(now.width, want.w) || !near(now.height, want.h);
    layer.style.width = px(want.w / zoom);
    layer.style.height = px(want.h / zoom);
    if (resized) refitLayer(layer);
  }

  function paint(layer, key) {
    layer.dataset.key = key;
    layer.replaceChildren();
    for (const part of drawn.get(key).values()) {
      const box = document.createElement("div");
      box.className = "mangit-lens-part";
      layer.append(box);
      renderBubbles(box, part.bubbles);
      if (part.url) box.prepend(finishedPicture(part));
    }
  }

  // In a shadow root, so the site's styles for its own pictures don't reach ours and its scripts don't count it.
  function finishedPicture({ url, top, height }) {
    const host = document.createElement("div");
    host.className = "mangit-lens-picture";
    const root = host.attachShadow({ mode: "closed" });
    const put = (node) => {
      node.style.cssText = `position:absolute;left:0;width:100%;top:${top * 100}%;height:${height * 100}%`;
      root.replaceChildren(node);
    };
    const img = new Image();
    img.alt = "";
    img.onerror = async () => {
      // A site can forbid pictures from elsewhere. A canvas is not one.
      const bmp = await createImageBitmap(await (await fetch(url)).blob()).catch(() => null);
      if (!bmp) return;
      const canvas = Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height });
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      put(canvas);
    };
    img.src = url;
    put(img);
    return host;
  }

  // ---------------------------------------------------------------- what happens on the page

  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sync();
    });
  };
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
  new ResizeObserver(later).observe(document.body);
  addEventListener("resize", later);

  // Tell the side panel when the reader stops scrolling or turns the page; with auto-translate on, it translates
  // the pages that came into view.
  let timer = 0;
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(() => chrome.runtime.sendMessage({ type: "lens/moved" }).catch(() => {}), 700);
  };
  addEventListener("scroll", () => (later(), moved()), { passive: true, capture: true });
  document.addEventListener("load", (e) => e.target instanceof HTMLImageElement && (later(), moved()), true);
  // Nothing announces that a canvas was redrawn.
  let canvases = "";
  setInterval(() => {
    if (document.hidden) return;
    const now = pictures().filter((el) => el instanceof HTMLCanvasElement && el.width >= MIN_SIDE).map(keyOf).join(" ");
    if (now === canvases) return;
    canvases = now;
    later();
    moved();
  }, 500);

  const answers = {
    "lens/scan": (m) => scan(m.minWidth),
    "lens/read": (m) => read(m.id, m.key),
    "lens/stage": stage,
    "lens/unstage": unstage,
    // Still the same picture, on the screen or close to it?
    "lens/here": (m) =>
      m.pieces.some((p) => {
        const el = byId(p.id);
        const r = el && keyOf(el) === p.key && boxOf(el);
        return r && r.y + (p.top + p.height) * r.h > -innerHeight / 2 && r.y + p.top * r.h < innerHeight * 1.5;
      }),
    // Finished pages among these: { page: how it was made }.
    "lens/drawn": (m) => {
      const found = {};
      for (const parts of drawn.values()) for (const page of m.pages) if (parts.get(page)?.final) found[page] = parts.get(page).final;
      return found;
    },
    "lens/show": show,
    "lens/drop": (m) => drop(m.page),
    "lens/original": () => showOriginal,
    "lens/toggle": (m) => {
      showOriginal = m.original ?? !showOriginal;
      sync();
      return showOriginal;
    },
    "lens/clear": () => {
      for (const parts of drawn.values()) for (const page of [...parts.keys()]) forget(parts, page);
      drawn.clear();
      showOriginal = false;
      sync();
    },
  };
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    const answer = answers[msg?.type];
    if (!answer) return false;
    Promise.resolve(answer(msg)).then((r) => reply(r ?? null), (err) => (console.warn("Mangit", err), reply(null)));
    return true;
  });
})();
