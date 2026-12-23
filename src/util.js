// Small shared helpers. Runs in both Node and the browser: no imports.

const isObj = v => v !== null && typeof v === 'object';
export { isObj };

/** Deep copy of JSON-like data. */
export function clone(v) {
  if (!isObj(v)) return v;
  if (Array.isArray(v)) return v.map(clone);
  const out = {};
  for (const k of Object.keys(v)) if (v[k] !== undefined) out[k] = clone(v[k]);
  return out;
}

/** Deep copy, trimming long decimals to 7 significant digits to save bandwidth. */
export function pack(v) {
  if (typeof v === 'number') {
    if (Number.isInteger(v) || !(Math.abs(v) < 1e6)) return Number.isFinite(v) ? v : null;
    return +v.toPrecision(7);
  }
  if (!isObj(v)) return typeof v === 'function' || v === undefined ? null : v;
  if (Array.isArray(v)) return v.map(pack);
  const out = {};
  for (const k of Object.keys(v)) if (v[k] !== undefined && typeof v[k] !== 'function') out[k] = pack(v[k]);
  return out;
}

// Patch format: undefined = same, [0,value] = replace,
// [1,{key:patch},[removed]] = object, [2,length,{index:patch}] = array.
export function diff(a, b) {
  if (a === b) return undefined;
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) return [0, b];
  const changes = {};
  let changed = false;
  if (Array.isArray(b)) {
    for (let i = 0; i < b.length; i++) {
      const d = i < a.length ? diff(a[i], b[i]) : [0, b[i]];
      if (d) { changes[i] = d; changed = true; }
    }
    return changed || a.length !== b.length ? [2, b.length, changes] : undefined;
  }
  const removed = [];
  for (const k of Object.keys(b)) {
    const d = Object.hasOwn(a, k) ? diff(a[k], b[k]) : [0, b[k]];
    if (d) { changes[k] = d; changed = true; }
  }
  for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) removed.push(k);
  if (!changed && !removed.length) return undefined;
  return removed.length ? [1, changes, removed] : [1, changes];
}

export function patch(a, p) {
  if (!p) return a;
  if (p[0] === 0) return p[1];
  if (p[0] === 2) {
    a.length = Math.min(a.length, p[1]);
    for (const i of Object.keys(p[2])) a[i] = patch(a[i], p[2][i]);
    return a;
  }
  for (const k of Object.keys(p[1])) a[k] = patch(a[k], p[1][k]);
  for (const k of p[2] || []) delete a[k];
  return a;
}

/** Path of the first difference between two values, or null. */
export function firstDifference(a, b, path = 'state') {
  if (Object.is(a, b) || (a === 0 && b === 0)) return null;
  if (!isObj(a) || !isObj(b)) return { path, a, b };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === undefined && b[k] === undefined) continue;
    const d = firstDifference(a[k], b[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Seeded random number generator (mulberry32). */
export function makeRandom(seed) {
  let a = typeof seed === 'string' ? hashString(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
