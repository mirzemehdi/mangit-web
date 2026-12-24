// A bubble result we shouldn't trust: nothing written for text that was read, a guess, or still in the source script.
export function needsSecondOpinion(r, target) {
  if (!r.translation) return Boolean(r.original);
  if (!r.confident) return true;
  if (target !== "ja" && /[぀-ヿ一-鿿가-힯]/.test(r.translation)) return true;
  return false;
}
