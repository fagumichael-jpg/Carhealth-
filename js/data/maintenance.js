// Maintenance reminders, based on Nissan's schedule for the 2017 Maxima (3.5L V6, CVT)
// with Canadian winter driving in mind. The 2017 Maxima does not report its odometer over OBD,
// so the person types it in once, and the app adds the km from every drive it records.

import { settings } from './store.js';

const DAY = 86400000;
const MONTH = 30.44 * DAY;

// km: distance interval, months: time interval (whichever comes first).
export const ITEMS = [
  { id: 'oil', name: 'Oil and filter change', km: 8000, months: 6, note: '0W-20 synthetic, about 4.9 L with filter.' },
  { id: 'rotate', name: 'Tire rotation', km: 8000, months: 6, note: 'Good time to check tread and pressure too.' },
  { id: 'brakes', name: 'Brake check (pads and rotors)', km: 24000, months: 12, note: 'Salt and winter wear brakes faster.' },
  { id: 'cabin', name: 'Cabin air filter', km: 24000, months: 12, note: 'Behind the glove box. Easy to do yourself.' },
  { id: 'air', name: 'Engine air filter', km: 48000, months: 36, note: 'Check it at every oil change if roads are dusty.' },
  { id: 'brakefluid', name: 'Brake fluid flush', km: null, months: 36, note: 'Brake fluid soaks up water over time.' },
  { id: 'cvt', name: 'CVT fluid change', km: 96000, months: null, note: 'Use Nissan NS-3 fluid only.' },
  { id: 'battery', name: 'Battery test', km: null, months: 12, note: 'Free at most parts stores. Best before winter.' },
  { id: 'plugs', name: 'Spark plugs', km: 169000, months: null, note: 'Iridium plugs. Back row needs the intake plenum off.' },
  { id: 'coolant', name: 'Engine coolant', km: 169000, months: null, note: 'First change at 169,000 km, then every 96,000 km. Nissan blue coolant.' },
];

const key = () => (settings().practice ? 'carhealth-maint-practice' : 'carhealth-maint');
let mem = {};

export function loadMaint() {
  try {
    return JSON.parse(localStorage.getItem(key()) || 'null') || { odo: null, done: {} };
  } catch {
    return mem[key()] || { odo: null, done: {} };
  }
}
export function saveMaint(m) {
  try {
    localStorage.setItem(key(), JSON.stringify(m));
  } catch {
    mem[key()] = m;
  }
  return m;
}

// Odometer now = what the person last typed + km driven with the app since then.
export function odometer(drives, m = loadMaint()) {
  if (!m.odo) return null;
  const extra = drives.filter((d) => d.at > m.odo.at).reduce((s, d) => s + (d.distanceKm || 0), 0);
  return Math.round(m.odo.km + extra);
}

export function setOdometer(km) {
  const m = loadMaint();
  m.odo = { km: Math.round(km), at: Date.now() };
  return saveMaint(m);
}

export function markDone(id, drives) {
  const m = loadMaint();
  m.done[id] = { km: odometer(drives, m), at: Date.now() };
  return saveMaint(m);
}

// For each item: how far until it's due, and a tone.
export function maintStatus(drives) {
  const m = loadMaint();
  const odo = odometer(drives, m);
  const list = ITEMS.map((it) => {
    const d = m.done[it.id];
    let kmLeft = null;
    let daysLeft = null;
    if (it.km && d && d.km != null && odo != null) kmLeft = d.km + it.km - odo;
    if (it.months && d) daysLeft = Math.round((d.at + it.months * MONTH - Date.now()) / DAY);
    const known = kmLeft != null || daysLeft != null;
    // Share of the interval left, so "1,000 km left" on an oil change counts as soon.
    const kmShare = kmLeft != null ? kmLeft / it.km : 1;
    const dayShare = daysLeft != null ? daysLeft / (it.months * 30.44) : 1;
    const share = Math.min(kmShare, dayShare);
    let tone = 'green';
    if (!known) tone = 'gray';
    else if (share <= 0) tone = 'red';
    else if (share <= 0.15) tone = 'yellow';
    let when;
    if (!known) when = 'Not logged yet';
    else if (share <= 0) when = 'Due now' + (kmLeft != null && kmLeft < 0 ? ` (${Math.abs(Math.round(kmLeft)).toLocaleString()} km over)` : '');
    else {
      const parts = [];
      if (kmLeft != null) parts.push(`${Math.round(kmLeft).toLocaleString()} km`);
      if (daysLeft != null) parts.push(daysLeft > 60 ? `${Math.round(daysLeft / 30.44)} months` : `${daysLeft} days`);
      when = 'Due in ' + parts.join(' or ');
    }
    return { ...it, tone, when, share, last: d || null };
  });
  // Winter tires: Ontario reminder in the fall and spring.
  const month = new Date().getMonth();
  const winter = m.done.winterOn && (!m.done.winterOff || m.done.winterOn.at > m.done.winterOff.at);
  if ((month >= 9 || month <= 1) && !winter) list.unshift({ id: 'winterOn', name: 'Put on winter tires', tone: month >= 10 || month <= 1 ? 'yellow' : 'green', when: 'Before the first snow', note: 'Below 7°C, winter tires grip much better.', share: 0.1, seasonal: true });
  if (month >= 3 && month <= 4 && winter) list.unshift({ id: 'winterOff', name: 'Take off winter tires', tone: 'yellow', when: 'Once it stays above 7°C', note: 'Soft winter rubber wears fast in the heat.', share: 0.1, seasonal: true });
  list.sort((a, b) => (a.tone === 'gray') - (b.tone === 'gray') || a.share - b.share);
  return { odo, list, hasOdo: !!m.odo };
}

export function maintCard(drives) {
  const st = maintStatus(drives);
  if (!st.hasOdo) return { id: 'maint', tone: 'gray', title: 'Maintenance', word: 'Set up', reason: 'Enter the odometer once to get reminders.' };
  const due = st.list.filter((i) => i.tone === 'red');
  const soon = st.list.filter((i) => i.tone === 'yellow');
  if (due.length) return { id: 'maint', tone: 'yellow', title: 'Maintenance', word: due.length === 1 ? 'Due now' : `${due.length} due`, reason: due[0].name + (due.length > 1 ? ` and ${due.length - 1} more.` : ' is due.') };
  if (soon.length) return { id: 'maint', tone: 'yellow', title: 'Maintenance', word: 'Coming up', reason: `${soon[0].name}: ${soon[0].when.toLowerCase()}.` };
  const next = st.list.find((i) => i.tone === 'green');
  return { id: 'maint', tone: 'green', title: 'Maintenance', word: 'Up to date', reason: next ? `Next: ${next.name.toLowerCase()}, ${next.when.toLowerCase()}.` : 'Nothing due.' };
}

// Pretend service history for practice mode.
export function seedPracticeMaint() {
  if (!settings().practice) return;
  const m = loadMaint();
  if (m.odo) return;
  const now = Date.now();
  const odoKm = 84200;
  const ago = (km, days) => ({ km: odoKm - km, at: now - days * DAY });
  m.odo = { km: odoKm, at: now - 1000 };
  m.done = {
    oil: ago(7350, 150),
    rotate: ago(7350, 150),
    brakes: ago(15000, 240),
    cabin: ago(15000, 240),
    air: ago(30000, 500),
    brakefluid: ago(40000, 700),
    cvt: ago(84200, 2900),
    battery: ago(20000, 390),
    plugs: ago(84200, 2900),
    coolant: ago(84200, 2900),
    winterOn: ago(1200, 30),
  };
  saveMaint(m);
}
