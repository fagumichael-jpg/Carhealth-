// What the owner has told the app about the car ("the light comes on after remote start"),
// and the back-and-forth with Claude. Kept on the phone and sent with every "What's wrong?" check.
import { settings } from './store.js';

const k = (name) => `carhealth-${name}${settings().practice ? '-practice' : ''}`;
let mem = {};
const load = (name) => {
  try { return JSON.parse(localStorage.getItem(k(name)) || '[]'); } catch { return mem[k(name)] || []; }
};
const save = (name, v) => {
  try { localStorage.setItem(k(name), JSON.stringify(v)); } catch { mem[k(name)] = v; }
};

export const notes = () => load('notes');
export function addNote(text) {
  const t = text.trim();
  if (!t) return;
  const list = notes();
  if (list.some((n) => n.text === t)) return;
  list.push({ at: Date.now(), text: t.slice(0, 600) });
  save('notes', list.slice(-30));
}
export function removeNote(at) {
  save('notes', notes().filter((n) => n.at !== +at));
}

// Conversation: [{ q, a, at }]. Last 8 turns kept.
export const thread = () => load('thread');
export function addTurn(q, a) {
  const t = thread();
  t.push({ q, a, at: Date.now() });
  save('thread', t.slice(-8));
}
export const clearThread = () => save('thread', []);
