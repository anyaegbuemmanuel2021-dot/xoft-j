const STOP = new Set('the and for that this with you are was what who how can have has not but from your about into just they them then than when where which will would could should there their been were also some any all our out one'.split(' '));
export const tokenize = (s) => String(s).toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter((w) => w.length > 2 && !STOP.has(w));
export function jaccard(a, b) {
  const A = new Set(tokenize(a)), B = new Set(tokenize(b));
  if (!A.size || !B.size) return 0;
  let i = 0; for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
}
