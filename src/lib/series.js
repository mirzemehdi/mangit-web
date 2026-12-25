// The reader's own character names are kept per series, on this computer.

// "One Piece - Chapter 1102 - MangaSite" -> "one-piece"
export function seriesFromTitle(title = "") {
  const cleaned = title
    .split(/\s[|\-–—:]\s/)[0]
    .replace(/\b(ch(apter)?|ep(isode)?|vol(ume)?|#)\s*\.?\s*\d+.*$/i, "")
    .trim();
  return cleaned || title.trim();
}

export function seriesKey(name) {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
