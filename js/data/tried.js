// Fixes the person has already tried for a code, so the "Most likely causes" list
// can move on to the next suspect. Stored on the phone, separately for practice mode.
import { settings } from './store.js';

const key = () => (settings().practice ? 'carhealth-tried-practice' : 'carhealth-tried');
let mem = {};
function load() {
  try { return JSON.parse(localStorage.getItem(key()) || '{}'); } catch { return mem[key()] || {}; }
}
function save(t) {
  try { localStorage.setItem(key(), JSON.stringify(t)); } catch { mem[key()] = t; }
}
export function triedFor(code) {
  return load()[code] || {};
}
export function markTried(code, name, fixed = false) {
  const t = load();
  (t[code] ||= {})[name] = { at: Date.now(), fixed };
  save(t);
}
export function undoTried(code, name) {
  const t = load();
  if (t[code]) delete t[code][name];
  save(t);
}
// Ranked suspects: home fixes first in the book order, then shop jobs, skipping tried ones.
export function rankCauses(code, fixes) {
  const tried = triedFor(code);
  const left = fixes.filter((f) => !tried[f.name]);
  const ordered = [...left.filter((f) => f.tag !== 'shop'), ...left.filter((f) => f.tag === 'shop')];
  const done = fixes.filter((f) => tried[f.name]).map((f) => ({ ...f, triedAt: tried[f.name].at, fixed: !!tried[f.name].fixed }));
  return { next: ordered.slice(0, 3), done, allTried: !left.length };
}
