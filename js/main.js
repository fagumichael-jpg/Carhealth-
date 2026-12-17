import { car } from './car.js';
import * as store from './data/store.js';
import { seedPracticeHistory } from './data/practice-seed.js';
import { describe, TAGS } from './data/codes.js';
import { evaluate, engineCard, batteryStatus, coolingStatus, fuelStatus, overall, uniqueCodes, learningState, METRICS, economyStatus, batteryStrength, electricalParts, transmissionStatus, tireStatus, TIRES, TIRE_SPEC_KPA, CVT_DEG_LIMIT } from './data/health.js';
import { toPsi, probeReport } from './obd/nissan.js';
import { maintStatus, maintCard, setOdometer, markDone, seedPracticeMaint } from './data/maintenance.js';
import { askForHelp } from './ai.js';
import { rankCauses, markTried, undoTried } from './data/tried.js';
import { checklistFor, progressFor, setStep, resetChecklist } from './data/checklists.js';
import { notes, addNote, removeNote, thread, addTurn, clearThread } from './data/notes.js';
import { SCENARIOS } from './obd/transport-sim.js';
import { bleSupported } from './obd/transport-ble.js';
import { esc, ICON, SYMBOL, COLOR, FG, back, temp, tempUnit, toTemp, speed, dist, speedUnit, toSpeed, dayName, when, lineChart, barChart, carMap } from './ui/util.js';

export const VERSION = '1.6.0';
const app = document.getElementById('app');
const ui = {}; // per-screen state (open sections etc.)

// ---------------- data ----------------
async function load() {
  const [scans, drives, recordings] = await Promise.all([store.all('scans'), store.all('drives'), store.all('recordings')]);
  return { scans, drives, recordings, scan: scans[scans.length - 1] || null };
}

// ---------------- shell ----------------
const ROUTES = { '': home, fix, normal, trips, trip, selftests, engine, battery, cooling, fuel, modules, help, live, settings: settingsScreen, history, economy, maintenance, cvt, tires, nissan: nissanTest };

async function render() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  const screen = ROUTES[name] || home;
  car.extraKeys = name === 'live' ? ['load', 'maf', 'timing', 'o2B1S1', 'o2B2S1', 'ecuVolts', 'fuel', 'iat'] : [];
  const html = await screen(await load());
  app.innerHTML = (store.settings().practice ? '<div class="practice-banner"><span class="dot" style="background:#9b7bff"></span>Practice mode · pretend car</div>' : '') + html + tabBar(name);
  if (render.scrollTop) window.scrollTo(0, 0);
  render.scrollTop = false;
}
window.addEventListener('hashchange', () => {
  render.scrollTop = true;
  render();
});

// Re-render on car events, but not while the person is typing.
let pending = null;
function refresh() {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  clearTimeout(pending);
  pending = setTimeout(render, 50);
}
car.addEventListener('state', refresh);
car.addEventListener('scan', refresh);
car.addEventListener('drive', refresh);
car.addEventListener('cranking', refresh);
car.addEventListener('live', () => updateLive());

// Buttons use data-act="name" and are handled here.
app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const arg = el.dataset.arg;
  const fn = ACTIONS[act];
  if (fn) {
    e.preventDefault();
    await fn(arg, el);
  }
});
app.addEventListener('input', (e) => {
  if (e.target.id === 'desc' || e.target.id === 'q') ui.draft = e.target.value;
});
app.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'q' && e.target.tagName === 'INPUT') {
    e.preventDefault();
    ACTIONS.ask();
  }
});
app.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-set]');
  if (!el) return;
  const key = el.dataset.set;
  const val = el.type === 'checkbox' ? el.checked : el.value;
  await applySetting(key, val);
});

function toggle(key) {
  ui[key] = !ui[key];
  render();
}

const ACTIONS = {
  check: () => runScan(),
  toggle: (k) => toggle(k),
  map: (k) => ((ui.map = ui.map === k ? null : k), render()),
  tab: (k) => ((ui.batteryTab = k), render()),
  startClear: () => ((ui.askClear = true), render()),
  cancelClear: () => ((ui.askClear = false), render()),
  doClear: async () => {
    ui.askClear = false;
    overlay('Clearing the codes', ['Turning off the engine light']);
    try {
      await car.clearCodes();
      ui.cleared = true;
      await car.fullScan(() => {});
    } catch (err) {
      alertBox(err.message);
    }
    closeOverlay();
    render();
  },
  ask: async () => {
    const el = document.getElementById('q') || document.getElementById('desc');
    const q = ((el || {}).value || '').trim();
    if (!q) return el && el.focus();
    addNote(q);
    ui.draft = '';
    if (!location.hash.startsWith('#/help')) {
      ui.skipAuto = true;
      location.hash = '#/help';
    }
    await runHelp(q);
  },
  chip: (text) => {
    const el = document.getElementById('desc') || document.getElementById('q');
    if (!el) return;
    el.value = (el.value.trim() ? el.value.trim().replace(/[.]?$/, '. ') : '') + text;
    ui.draft = el.value;
    el.focus();
  },
  delNote: (at) => (removeNote(at), render()),
  newChat: () => {
    clearThread();
    ui.helpAnswer = null;
    ui.helpError = null;
    render();
  },
  connect: async () => {
    await car.connect();
    if (car.state === 'error') alertBox(car.error);
  },
  disconnect: () => car.disconnect(),
  record: async () => {
    if (car.recording) await car.stopRecording();
    else car.startRecording();
    render();
  },
  simStart: () => car.sim && car.sim.startEngine(),
  simStop: () => car.sim && car.sim.stopEngine(),
  forget: () => {
    store.saveSettings({ adapterId: null, adapterName: null });
    render();
  },
  resetPractice: async () => {
    if (!ui.confirmReset) return ((ui.confirmReset = true), render());
    ui.confirmReset = false;
    await store.clearAll();
    await seedPracticeHistory();
    render();
  },
  closeOverlay: () => closeOverlay(),
  setOdo: async () => {
    const v = parseInt(((document.getElementById('odo') || {}).value || '').replace(/[^0-9]/g, ''), 10);
    if (!v || v < 1000 || v > 1000000) return alertBox('Type the odometer in km, like 84200.');
    setOdometer(v);
    render();
  },
  tried: (arg) => {
    const [code, i] = arg.split('|');
    const f = (describe(code).fixes || [])[+i];
    if (f) markTried(code, f.name);
    render();
  },
  step: (id) => ((ui.step = ui.step === id ? null : id), render()),
  stepSet: (arg) => {
    const [code, id, st] = arg.split('|');
    const cur = progressFor(code)[id];
    setStep(code, id, cur && cur.s === st ? null : st);
    if (st === 'bad') ui.step = id;
    else {
      const list = checklistFor(code);
      const p = progressFor(code);
      const next = list && list.steps.find((x) => !p[x.id]);
      ui.step = next ? next.id : null;
    }
    render();
    const el = ui.step && document.getElementById('step-' + ui.step);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  fixReset: (code) => (resetChecklist(code), (ui.step = null), render()),
  tripKey: (k) => ((ui.tripKey = k), render()),
  fixed: (arg) => {
    const [code, i] = arg.split('|');
    const f = (describe(code).fixes || [])[+i];
    if (f) {
      markTried(code, f.name, true);
      addNote(`Fixed ${code} by doing: ${f.name}`);
    }
    render();
  },
  untried: (arg) => {
    const [code, i] = arg.split('|');
    const f = (describe(code).fixes || [])[+i];
    if (f) undoTried(code, f.name);
    render();
  },
  tireKey: (k) => ((ui.tireKey = k), render()),
  probe: async () => {
    const steps = ['Talking to the transmission', 'Talking to the body computer (tires)'];
    overlay('Testing transmission and tires', steps);
    try {
      await car.testNissan((name) => overlay('Testing transmission and tires', steps, name.startsWith('Body') ? 1 : 0));
      ui.tireCand = 0;
    } catch (err) {
      alertBox(err.message);
    }
    closeOverlay();
    render();
  },
  cvtYes: () => (nset('cvtOk', true), render()),
  cvtNo: () => ((ui.showProbe = true), alertBox('Thanks. Tap "Copy the results" and send them to Claude so it can fix the layout for this car.'), render()),
  cvtOff: () => (nset('cvtOk', false), render()),
  tireYes: () => {
    const p = nget('lastProbe');
    const c = p && p.tires[ui.tireCand || 0];
    if (c) nset('tireProfile', { req: c.req, off: c.off, scale: c.scale });
    render();
  },
  tireNo: () => ((ui.tireCand = (ui.tireCand || 0) + 1), render()),
  tireOff: () => (nset('tireProfile', null), render()),
  copyProbe: async () => {
    const p = nget('lastProbe');
    if (!p) return;
    try {
      await navigator.clipboard.writeText(probeReport(p));
      ui.copied = true;
    } catch {
      ui.showProbe = true;
    }
    render();
  },
  doneAsk: (id) => ((ui.doneAsk = id), render()),
  doneCancel: () => ((ui.doneAsk = null), render()),
  done: async (id) => {
    markDone(id, await store.all('drives'));
    ui.doneAsk = null;
    render();
  },
};

async function applySetting(key, val) {
  if (key === 'practice') {
    await car.disconnect();
    store.saveSettings({ practice: val });
    store.useDatabase(val);
    if (val) {
      await seedPracticeHistory();
      seedPracticeMaint();
    }
  } else if (key === 'scenario') {
    await car.disconnect();
    store.saveSettings({ scenario: val });
  } else store.saveSettings({ [key]: val });
  render();
}

// ---------------- overlays ----------------
function overlay(title, steps, current = 0, note = '') {
  let o = document.getElementById('overlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'overlay';
    o.className = 'overlay';
    document.body.appendChild(o);
  }
  o.innerHTML = `<div class="overlay-box" role="status" aria-live="polite"><div class="spinner"></div><h2>${esc(title)}</h2>
    ${steps.length > 1 ? `<div class="steps">${steps.map((s, i) => `<div class="${i < current ? 'done' : i === current ? '' : 'todo'}">${i < current ? '✓' : i === current ? '•' : '○'} ${esc(s)}</div>`).join('')}</div>` : ''}
    ${note ? `<div class="muted">${esc(note)}</div>` : ''}</div>`;
}
function closeOverlay() {
  const o = document.getElementById('overlay');
  if (o) o.remove();
}
function alertBox(msg) {
  let o = document.getElementById('overlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'overlay';
    o.className = 'overlay';
    document.body.appendChild(o);
  }
  o.innerHTML = `<div class="overlay-box" role="alertdialog"><h2>Something went wrong</h2><div class="body">${esc(msg)}</div>
    <button class="btn" onclick="document.getElementById('overlay').remove()">OK</button></div>`;
}

const SCAN_STEPS = ['Connecting to the car', 'Reading trouble codes', 'Reading what the engine was doing', 'Checking each cylinder for misfires', 'Checking the catalytic converter', 'Saving to history'];

async function runScan() {
  if (car.busy) return;
  const real = !store.settings().practice;
  if (real && !bleSupported()) return alertBox('This browser cannot use Bluetooth. On Android use Chrome. On iPhone use the Bluefy app.');
  overlay('Checking your car', SCAN_STEPS, 0, real ? 'Plug the adapter in and turn the key to ON.' : '');
  try {
    await car.fullScan((label, i) => overlay('Checking your car', SCAN_STEPS, i));
    closeOverlay();
    ui.cleared = false;
    location.hash = '#/engine';
    render();
  } catch (err) {
    closeOverlay();
    alertBox(err.message);
  }
}

async function runHelp(q) {
  ui.helpLoading = true;
  render();
  try {
    ui.helpAnswer = await askForHelp(q);
    ui.helpError = null;
    addTurn(q, ui.helpAnswer);
  } catch (err) {
    ui.helpError = err.message;
  }
  ui.helpLoading = false;
  render();
}

// ---------------- screens ----------------
function statusLine(scan) {
  const s = store.settings();
  if (car.state === 'connected') return `<div class="status-line fg-green"><span class="dot b-green"></span>Connected to the car${scan ? ' · checked ' + esc(when(scan.at)) : ''}</div>`;
  if (car.state === 'connecting') return `<div class="status-line fg-yellow"><span class="dot b-yellow"></span>Connecting…</div>`;
  if (car.state === 'error') return `<div class="status-line fg-red"><span class="dot b-red"></span>${esc(car.error)}</div>`;
  return `<div class="status-line muted"><span class="dot b-gray"></span>${scan ? 'Last checked ' + esc(when(scan.at)) : s.practice ? 'Practice car ready' : 'Not connected'}</div>`;
}

const SYS_ICON = {
  engine: '<path d="M10 18h6l3-4h10v4h5l3 4h3v10h-3l-3 4H18l-4-4h-4z"/><path d="M4 22v8"/><path d="M4 26h6"/><path d="M22 14v-4h8"/>',
  battery: '<rect x="6" y="14" width="36" height="24" rx="4"/><path d="M13 14v-4h6v4M29 14v-4h6v4"/><path d="M13 26h6M16 23v6M29 26h6"/>',
  cooling: '<path d="M20 30V10a4 4 0 0 1 8 0v20a8 8 0 1 1-8 0z"/><path d="M24 18v16"/><path d="M32 14h6M32 20h6M32 26h4"/>',
  fuel: '<path d="M27 6L13 27h10l-3 15 15-22H25z"/>',
  economy: '<path d="M10 40V10a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v30"/><path d="M7 40h26"/><rect x="14" y="12" width="12" height="9" rx="1"/><path d="M30 18h4a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0 5 0V17l-5-5"/>',
  maint: '<path d="M30 8a9 9 0 0 0-8.5 12L8 33.5a3.5 3.5 0 0 0 5 5L26.5 25A9 9 0 0 0 39 15l-5.5 5.5-5-1-1-5z"/>',
  check: '<rect x="9" y="6" width="30" height="36" rx="4"/><path d="M17 6v-2h14v2"/><path d="M15 19l3 3 6-6M15 31l3 3 6-6M28 20h6M28 32h6"/>',
  trips: '<path d="M8 38c6 0 6-10 12-10s6 10 12 10 6-12 8-20"/><circle cx="40" cy="12" r="4"/>',
  normal: '<path d="M6 38h36"/><path d="M6 30c8-12 12-12 18-4s10 6 18-10"/><path d="M6 20h36" stroke-dasharray="3 4"/>',
  cvt: '<circle cx="24" cy="24" r="7"/><path d="M24 6v6M24 36v6M6 24h6M36 24h6M11 11l4 4M33 33l4 4M37 11l-4 4M15 33l-4 4"/><circle cx="24" cy="24" r="14"/>',
  tires: '<circle cx="24" cy="24" r="17"/><circle cx="24" cy="24" r="7"/><path d="M24 7v4M24 37v4M7 24h4M37 24h4"/>',
  other: '<circle cx="24" cy="24" r="13"/><path d="M9 14a19 19 0 0 0 0 20M39 14a19 19 0 0 1 0 20"/><path d="M24 17v9M24 31v.5"/>',
};
const sysIcon = (id, tone) => `<svg width="30" height="30" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${SYS_ICON[id] || SYS_ICON.other}</svg>`;

function card(c, href, span) {
  return `<a class="card sys t-${c.tone}${span ? ' span2' : ''}" href="${href}">
    <span class="sys-icon">${sysIcon(c.id, c.tone)}</span>
    <div class="card-title">${esc(c.title)}</div>
    <span class="chip">${SYMBOL[c.tone]} ${esc(c.word)}</span>
    <div class="card-reason">${esc(c.reason)}</div>
    <div class="more">See details <span aria-hidden="true">›</span></div></a>`;
}

// "Still learning" panel: what the app is doing in the first two weeks, and what to do each drive.
function learnCard(learn) {
  const dayPct = Math.min(100, Math.round((Math.max(0, learn.day) / learn.of) * 100));
  const drvPct = Math.min(100, Math.round((learn.drives / 10) * 100));
  return `<section class="card learn">
    <div class="row" style="gap:12px"><span class="learn-icon" aria-hidden="true">${sysIcon('maint', 'gray').replace('currentColor', '#000')}</span><h2 style="font-size:23px">Learning your car's normal</h2></div>
    <div class="body">For the first 2 weeks the app learns what's normal for <b>this</b> Maxima. After that it warns you when something starts to drift, before the engine light comes on.</div>
    <div class="prog"><div class="row" style="justify-content:space-between"><span>Days</span><b>${Math.max(0, learn.day)} of ${learn.of}</b></div><div class="bar"><div style="width:${dayPct}%"></div></div></div>
    <div class="prog"><div class="row" style="justify-content:space-between"><span>Drives recorded</span><b>${learn.drives} of 10</b></div><div class="bar"><div style="width:${drvPct}%"></div></div></div>
    <div class="label-sm">Every time you drive</div>
    <div class="steps-sm">
      <div class="row"><span class="num">1</span><span>Leave the adapter plugged in.</span></div>
      <div class="row"><span class="num">2</span><span>Open the app <b>before</b> you start the car, and tap <b>Check my car</b>. That lets it test the battery as the engine starts.</span></div>
      <div class="row"><span class="num">3</span><span>Keep the app open on the screen while you drive. A phone holder helps.</span></div>
      <div class="row"><span class="num">4</span><span>Park and turn the car off. The drive saves by itself.</span></div>
    </div>
    <a class="more" href="#/normal">See what it has learned so far ›</a>
  </section>`;
}

const NORMAL_GROUPS = [
  ['Battery, starter and charging', ['crankV', 'crankSec', 'restV', 'parkDrop', 'idleV', 'driveV']],
  ['Fuel vapor (EVAP) system', ['evapRoom']],
  ['Cooling', ['warmupMin', 'runTemp']],
  ['Fuel mixture', ['ltftB1', 'ltftB2']],
  ['Misfires', ['misfireTotal']],
  ['Sensors and self-tests', ['o2B1', 'o2B2', 'catB1', 'catB2']],
  ['Idle and air flow', ['idleRpm', 'idleThrottle', 'idleMaf', 'idleTiming']],
  ['Gas use', ['economy']],
  ['Transmission (CVT)', ['cvtTemp', 'cvtMax', 'cvtSlip']],
  ['Tire pressure', ['tireFL', 'tireFR', 'tireRL', 'tireRR']],
];

// Every measurement the app learns, with this car's normal band and how it's doing now.
async function normal({ drives }) {
  const learn = learningState(drives);
  const fmt = (k, v) => (v == null ? '–' : METRICS[k].unit === 'kPa' ? Math.round(toPsi(v)) + ' psi' : METRICS[k].unit === '°C' ? temp(v) : (METRICS[k].unit === '' && METRICS[k].dp === 2 ? Math.round(v * 100) + '% room' : v.toFixed(METRICS[k].dp) + ' ' + METRICS[k].unit));
  const word = { green: 'Normal', yellow: 'Drifting', red: 'Out of range', gray: 'Not enough data' };
  return `${back()}
    <div class="stack6"><div class="eyebrow">Early warning</div><h1>Your car's normal</h1>
      <div class="muted" style="font-size:17px">${learn.done ? `Learned from ${learn.drives} drives. The green band is normal for this car.` : `Still learning: day ${Math.max(0, learn.day)} of ${learn.of}, ${learn.drives} drives so far. Bands appear once there's enough data.`}</div></div>
    ${NORMAL_GROUPS.map(([title, keys]) => `<div class="stack"><h2>${esc(title)}</h2>${keys
      .map((k) => {
        const e = evaluate(drives, k);
        const lo = e.band ? e.band.lo : null, hi = e.band ? e.band.hi : null;
        const vals = e.series.map((p) => p.v);
        const min = Math.min(...vals, lo ?? Infinity), max = Math.max(...vals, hi ?? -Infinity);
        const pad = (max - min) * 0.25 || 1;
        return `<div class="card normal-item t-${e.tone}">
          <div class="row" style="justify-content:space-between;align-items:baseline;gap:8px"><b style="font-size:19px">${esc(METRICS[k].label)}</b><span class="chip">${SYMBOL[e.tone]} ${word[e.tone]}</span></div>
          <div class="small muted">Lately ${esc(fmt(k, e.now))}${e.band ? ` · normal ${esc(fmt(k, lo))} to ${esc(fmt(k, hi))}` : ''}</div>
          ${e.series.length >= 2 ? lineChart({ points: e.series, band: e.band, min: min - pad, max: max + pad, fmt: (v) => (METRICS[k].dp === 2 ? v.toFixed(2) : v.toFixed(METRICS[k].dp)), label: METRICS[k].label + ' over time' }) : '<div class="muted small">Needs a few drives.</div>'}
        </div>`;
      })
      .join('')}</div>`).join('')}
    <div class="small muted">The phone only records while the app is open and connected. Everything stays on this phone for now.</div>`;
}

async function home({ scan, drives }) {
  const cards = [engineCard(scan), batteryStatus(drives), coolingStatus(drives), fuelStatus(drives, scan)];
  const cvtCard = transmissionStatus(drives, scan, car.nissan.cvt);
  const tireCard = tireStatus(drives, !!car.nissan.tires, tireSpec());
  const o = overall([...cards, cvtCard, tireCard]);
  const eco = economyStatus(drives);
  const mc = maintCard(drives);
  const ms = maintStatus(drives);
  const learn = learningState(drives);
  const last = [...drives].reverse().find((d) => d.distanceKm >= 1);
  const due = ms.list.filter((i) => i.tone === 'red' || i.tone === 'yellow').length;
  return `
  <header class="topbar2">
    <div><div class="car-name">2017 Nissan Maxima</div>
    <a class="odo-line" href="#/maintenance">${ms.odo ? `${ms.odo.toLocaleString()} km` : 'Add odometer'} <span>· Update ›</span></a></div>
    <img src="icons/icon-192.png" alt="" width="44" height="44">
  </header>
  <section class="hero t-${o.tone}">
    <div class="row" style="align-items:flex-start"><span class="hero-dot" aria-hidden="true">${SYMBOL[o.tone]}</span>
      <div class="stack6"><h1>${esc(o.headline)}</h1><div class="hero-sub">${esc(o.sub)}</div></div></div>
    <button class="big-btn" data-act="check" ${car.busy ? 'disabled' : ''}>${ICON.search} Check my car</button>
    ${statusLine(scan)}
  </section>
  ${car.state === 'connected' && car.drive && car.drive.crankV == null && !car.live.rpm ? '<div class="status-line muted">Start the engine now to test the battery.</div>' : ''}
  ${car.state === 'connected' && car.drive ? '<div class="drive-banner"><span class="rec-dot"></span><div><b>Recording this drive.</b><br>Keep the app open on the screen until you park and turn the car off.</div></div>' : ''}
  <h2 class="section">Your car</h2>
  <div class="grid2">${card(cards[0], '#/engine')}${card(cards[1], '#/battery')}</div>
  <div class="rows">
    ${rowItem(cards[2], '#/cooling')}
    ${rowItem(cards[3], '#/fuel')}
    ${rowItem(cvtCard, '#/cvt')}
    ${rowItem(tireCard, '#/tires')}
    ${rowItem(eco, '#/economy')}
  </div>
  <h2 class="section">Car care</h2>
  <div class="rows">
    ${(() => {
      const c = scan ? uniqueCodes(scan).find((x) => checklistFor(x.code)) : null;
      if (!c) return '';
      const cl = checklistFor(c.code), p = progressFor(c.code);
      const done = cl.steps.filter((x) => p[x.id]).length, bad = cl.steps.filter((x) => p[x.id] && p[x.id].s === 'bad').length;
      return rowItem({ id: 'check', tone: bad ? 'red' : 'yellow', title: 'Fix-it checklist', word: `${done} of ${cl.steps.length}`, reason: `${c.code}: ${bad ? bad + ' problem' + (bad > 1 ? 's' : '') + ' found. ' : ''}Step-by-step checks you can do at home.` }, '#/fix?' + c.code);
    })()}
    ${rowItem({ ...mc, title: 'Upcoming maintenance', reason: due ? `${due} item${due > 1 ? 's' : ''} due or coming up. ${mc.reason}` : mc.reason }, '#/maintenance')}
    ${rowItem({ id: 'trips', tone: last ? 'blue' : 'gray', title: 'Trips', word: last ? `${drives.length} saved` : 'None yet', reason: last ? `Last trip ${dayName(last.at)}: ${dist(last.distanceKm)}${last.economy ? ', ' + last.economy.toFixed(1) + ' L/100 km' : ''}.` : 'Drives are saved here while the app is connected.' }, '#/trips')}
    ${learn.done
      ? rowItem({ id: 'normal', tone: 'blue', title: "Your car's normal", word: 'Learned', reason: 'Graphs of what\'s normal for this Maxima.' }, '#/normal')
      : `<a class="row-item learn-row" href="#/normal"><span class="sys-icon sm t-cyan">${sysIcon('normal')}</span><div class="ri-text"><div class="ri-title">Learning your car's normal</div>
          <div class="ri-sub">Day ${Math.max(0, learn.day)} of ${learn.of} · ${learn.drives} of 10 drives. Tap to see how to help it learn.</div>
          <div class="mini-bar"><div style="width:${Math.min(100, Math.round((Math.min(learn.day / learn.of, learn.drives / 10)) * 100))}%"></div></div></div><span class="chev" aria-hidden="true">›</span></a>`}
    ${rowItem({ id: 'other', tone: 'gray', title: 'Brakes and airbags', word: 'Coming later', reason: 'ABS and airbag need Nissan-specific requests.' }, '#/modules')}
  </div>
  ${describePanel()}`;
}

function rowItem(c, href) {
  return `<a class="row-item t-${c.tone}" href="${href}">
    <span class="sys-icon sm">${sysIcon(c.id, c.tone)}</span>
    <div class="ri-text"><div class="ri-top"><span class="ri-title">${esc(c.title)}</span><span class="chip">${c.tone === 'blue' || c.tone === 'gray' ? '' : SYMBOL[c.tone] + ' '}${esc(c.word)}</span></div>
    <div class="ri-sub">${esc(c.reason)}</div></div>
    <span class="chev" aria-hidden="true">›</span></a>`;
}

// "Most likely causes", re-ranked as the person crosses off fixes they tried.
function causesBox(code, fixes) {
  const r = rankCauses(code, fixes);
  const idx = (f) => fixes.indexOf(fixes.find((x) => x.name === f.name));
  const short = (n) => esc(n.replace(/ \(.*\)$/, ''));
  const rows = r.next
    .map((f, i) => `<div class="cause"><div class="row" style="justify-content:space-between;align-items:baseline;gap:8px"><b>${i + 1}. ${short(f.name)}</b><span class="odds odds${i}">${['Most likely now', 'Possible', 'Less likely'][i].replace(' now', r.done.length ? ' now' : '')}</span></div>
      <div class="bar"><div style="width:${[75, 45, 20][i]}%" class="odds-bar${i}"></div></div>
      ${f.tag === 'shop' ? '<div class="small muted">A job for a mechanic.</div>' : `<div class="didfix"><span>Did this fix work?</span><button class="yn yes" data-act="fixed" data-arg="${esc(code)}|${idx(f)}" aria-label="Yes, it fixed it">${ICON.thumbUp} Yes</button><button class="yn no" data-act="tried" data-arg="${esc(code)}|${idx(f)}" aria-label="No, it didn't help">${ICON.thumbDown} No</button></div>`}</div>`)
    .join('');
  const done = r.done
    .map((f) => `<div class="tried-row"><span class="badge xs ${f.fixed ? 'b-green' : 'b-gray'}" aria-hidden="true">${f.fixed ? '✓' : '✕'}</span><div style="flex:1">${f.fixed ? `<b>${short(f.name)}</b> <span class="fg-green small">fixed it, ${esc(dayName(f.triedAt))}</span>` : `<s>${short(f.name)}</s> <span class="muted small">didn't help, ${esc(dayName(f.triedAt))}</span>`}</div><button class="link-btn" data-act="untried" data-arg="${esc(code)}|${idx(f)}">Undo</button></div>`)
    .join('');
  const fixedOne = r.done.find((f) => f.fixed);
  if (fixedOne) return `<div class="affects"><div class="label">Most likely causes</div>
    <div class="fixed-note"><b>You fixed it with the ${short(fixedOne.name).toLowerCase()}.</b> Clear the codes below, then drive normally for a week. If the light stays off, you're done. If it comes back, tap Undo.</div>${done}</div>`;
  return `<div class="affects"><div class="label">Most likely causes</div>
    ${r.allTried ? '<div class="body">You\'ve tried everything on the list. Tell me when it happens and I\'ll dig deeper.</div><a class="btn" href="#/help">Dig deeper</a>' : rows}
    ${done ? `<div class="label-sm" style="margin-top:4px">Already tried</div>${done}` : ''}
    <div class="small muted">After a fix, clear the codes and drive for a few days. If the light comes back, tap "No" and the list moves to the next one. How to check each one is under Possible fixes.</div></div>`;
}

function evapScore(drives) {
  const e = evaluate(drives, 'evapRoom');
  if (e.series.length < 2) return '';
  const w = e.now <= 0.05 ? 'Right at the edge of failing' : e.now < 0.25 ? 'Close to failing' : 'Passing with room to spare';
  return `<div class="affects"><div class="label">Leak test score over time</div>
    <div class="body" style="font-size:18px"><b class="fg-${e.now < 0.25 ? 'yellow' : 'green'}">${w}.</b> Higher is better. If a fix works, this climbs back into the green band after the next overnight test.</div>
    ${lineChart({ points: e.series.map((p) => ({ at: p.at, v: p.v * 100 })), band: e.band && { lo: e.band.lo * 100, hi: Math.min(100, e.band.hi * 100) }, min: 0, max: 100, fmt: (v) => Math.round(v) + '%', unitLabel: 'Room before the test fails', label: 'EVAP leak test score over time' })}</div>`;
}

function fixButton(code) {
  const cl = checklistFor(code), p = progressFor(code);
  const done = cl.steps.filter((x) => p[x.id]).length;
  return `<a class="btn fix-btn" href="#/fix?${esc(code)}"><span>${sysIcon('check')}</span><span>Fix-it checklist<small>${done ? `${done} of ${cl.steps.length} checked` : `${cl.steps.length} checks you can do at home`}</small></span><span class="chev">›</span></a>`;
}

// ---- Fix-it checklist ----
async function fix({ scan }) {
  const code = decodeURIComponent(location.hash.split('?')[1] || '') || (scan ? (uniqueCodes(scan).find((c) => checklistFor(c.code)) || {}).code : '');
  const cl = code && checklistFor(code);
  if (!cl) return `${back('#/engine')}<h1>Fix-it checklist</h1><div class="body">There's no checklist for this code yet. Tap Ask and describe what's happening.</div>`;
  const p = progressFor(code);
  const tried = Object.fromEntries(rankCauses(code, describe(code).fixes || []).done.map((f) => [f.name, f]));
  const done = cl.steps.filter((x) => p[x.id]).length;
  const bad = cl.steps.filter((x) => p[x.id] && p[x.id].s === 'bad');
  if (ui.step === undefined || (ui.stepCode !== code)) {
    const next = cl.steps.find((x) => !p[x.id]);
    ui.step = next ? next.id : null;
    ui.stepCode = code;
  }
  const said = notes().slice(-3);
  const ST = { ok: ['✓', 'Looked fine', 'b-green'], bad: ['!', 'Found a problem', 'b-red'], skip: ['–', 'Skipped', 'b-gray'] };
  return `${back('#/engine')}
    <div class="stack6"><div class="eyebrow">Fix-it checklist</div><h1>${esc(code)} · ${esc(cl.title)}</h1></div>
    <div class="card fix-head">
      <div class="row" style="justify-content:space-between"><b style="font-size:20px">${done} of ${cl.steps.length} checked</b>${bad.length ? `<span class="chip-red">${bad.length} problem${bad.length > 1 ? 's' : ''} found</span>` : ''}</div>
      <div class="prog"><div class="bar"><div style="width:${Math.round((done / cl.steps.length) * 100)}%"></div></div></div>
      <div class="body" style="font-size:18px">${esc(cl.intro)}</div>
      <div class="small muted">${esc(cl.safety)}</div>
    </div>
    ${Object.keys(tried).length || said.length ? `<div class="card fix-known"><div class="label-sm">What we know so far</div>
      ${Object.values(tried).map((f) => `<div class="tried-row"><span class="badge xs ${f.fixed ? 'b-green' : 'b-gray'}">${f.fixed ? '✓' : '✕'}</span><div>${esc(f.name.replace(/ \(.*\)$/, ''))}: ${f.fixed ? 'you said it fixed it' : 'tried, didn\'t help'}</div></div>`).join('')}
      ${said.map((n) => `<div class="tried-row"><span class="badge xs b-blue">“</span><div>${esc(n.text)}</div></div>`).join('')}</div>` : ''}
    ${bad.length ? `<div class="card fix-bad"><div class="label-sm">Problems found</div>${bad.map((x) => `<div class="body" style="font-size:18px"><b>${esc(x.title)}:</b> ${esc(x.fix)}</div>`).join('')}</div>` : ''}
    <div class="steps">${cl.steps
      .map((x, i) => {
        const st = p[x.id];
        const open = ui.step === x.id;
        const t = x.tried && tried[x.tried];
        return `<div class="card step${open ? ' open' : ''}${st ? ' s-' + st.s : ''}" id="step-${x.id}">
          <button class="step-head" data-act="step" data-arg="${x.id}" aria-expanded="${open}">
            <span class="badge sm ${st ? ST[st.s][2] : 'b-num'}" aria-hidden="true">${st ? ST[st.s][0] : i + 1}</span>
            <span class="step-t"><b>${esc(x.title)}</b><small>${esc(x.level)} · ${esc(x.time)} · ${esc(x.cost)}</small>${st ? `<small class="st-${st.s}">${ST[st.s][1]}, ${esc(dayName(st.at))}</small>` : t ? `<small class="st-skip">${t.fixed ? 'You said this fixed it' : 'Tried already, didn\'t help'}</small>` : ''}</span>
            <span class="chev" aria-hidden="true">${open ? '˅' : '›'}</span>
          </button>
          ${open ? `<div class="step-body">
            ${x.need.length ? `<div class="label-sm">You need</div><div class="need">${x.need.map((n) => `<span>${esc(n)}</span>`).join('')}</div>` : ''}
            <div class="label-sm">How</div>
            ${x.how.map((h, j) => `<div class="row how"><span class="num">${j + 1}</span><span>${esc(h)}</span></div>`).join('')}
            <div class="pf ok"><b>Looks fine if:</b> ${esc(x.pass)}</div>
            <div class="pf bad"><b>Problem if:</b> ${esc(x.fail)}</div>
            ${st && st.s === 'bad' ? `<div class="pf todo"><b>What to do:</b> ${esc(x.fix)}</div>` : ''}
            <div class="step-btns">
              <button class="yn yes${st && st.s === 'ok' ? ' on' : ''}" data-act="stepSet" data-arg="${esc(code)}|${x.id}|ok">✓ Looks fine</button>
              <button class="yn no${st && st.s === 'bad' ? ' on' : ''}" data-act="stepSet" data-arg="${esc(code)}|${x.id}|bad">! Found a problem</button>
              <button class="yn skip${st && st.s === 'skip' ? ' on' : ''}" data-act="stepSet" data-arg="${esc(code)}|${x.id}|skip">Skip</button>
            </div>
          </div>` : ''}
        </div>`;
      })
      .join('')}</div>
    <div class="card fix-confirm"><div class="label-sm">How to know it's fixed</div><div class="body" style="font-size:18px">${esc(cl.confirm)}</div>
      <a class="btn outline" href="#/selftests">Open Self-tests</a></div>
    <a class="btn describe-go" href="#/help">Still stuck? Tell me what's happening</a>
    ${done ? `<button class="link-btn" data-act="fixReset" data-arg="${esc(code)}">Start the checklist over</button>` : ''}`;
}

async function engine({ scan, scans, drives }) {
  ui._drives = drives;
  if (!scan) {
    return `${back()}<h1>Engine light</h1><div class="body">No check yet. Plug in the adapter, turn the key to ON, and tap the button.</div>
      <button class="big-btn" data-act="check">${ICON.search} Check my car</button>`;
  }
  const codes = uniqueCodes(scan);
  const firstSeen = {};
  for (const s of scans) for (const c of uniqueCodes(s)) firstSeen[c.code] = firstSeen[c.code] || s.at;
  const firstScanWith = (code) => scans.find((s) => uniqueCodes(s).some((c) => c.code === code));
  const cleared = ui.cleared ? `<div class="notice bg-green fg-green" style="border-color:var(--green)">Codes cleared. The engine light should turn off. If it comes back, the problem is still there.</div>` : '';
  if (!codes.length) {
    return `${back()}
      <div class="row"><div style="flex:none;width:76px;height:76px;border-radius:18px;border:3px solid var(--green);display:flex;align-items:center;justify-content:center" class="bg-green">${ICON.engine('#34C759')}</div>
      <div class="stack6"><h1>No trouble codes</h1><div class="muted">Checked ${esc(when(scan.at))} · saved to history</div></div></div>
      ${cleared}
      <div class="card t-green"><div class="verdict bg-green"><span class="badge">✓</span><div class="word fg-green">All clear</div></div>
      <div class="verdict-body"><div class="body">The engine computer has no stored or pending codes${scan.mil ? ', but it says the engine light is on. If you see it on the dashboard, check again after the next drive.' : '. The engine light should be off.'}</div></div></div>
      ${scan.permanent && scan.permanent.length ? '' : ''}
      <button class="btn outline" data-act="check">Check again</button>`;
  }
  const n = codes.length;
  const tone = codes.some((c) => describe(c.code).level === 'red') ? 'red' : 'yellow';
  const blocks = codes
    .map((c, idx) => {
      const d = describe(c.code);
      const t = d.level;
      const first = firstSeen[c.code];
      const fs = firstScanWith(c.code);
      const newer = fs ? codes.filter((x) => !uniqueCodes(fs).some((y) => y.code === x.code)).length : 0;
      const KIND_NOTE = { stored: 'Confirmed: the car turned the light on for this.', pending: 'Pending: seen once. If it happens again, the light comes on.', permanent: "Permanent: stays until the car's own test passes. Clearing won't remove it." };
      const kind = c.kinds.map((k) => KIND_NOTE[k]).join(' ');
      const fixOpen = ui['fix' + idx];
      const fixes = d.fixes || [];
      const tried = Object.fromEntries(rankCauses(c.code, fixes).done.map((f) => [f.name, { at: f.triedAt, fixed: f.fixed }]));
      const days = first ? Math.max(0, Math.round((Date.now() - first) / 86400000)) : 0;
      const since = first ? (days === 0 ? 'First seen today' : `First seen ${dayName(first)} (${days} day${days === 1 ? '' : 's'} ago)`) : 'First seen today';
      const driven = scan.mil && scan.distMil > 0 ? ' · ' + dist(scan.distMil) + ' with light on' : '';
      const okSafe = t !== 'red';
      return `
      <div class="card code-card t-${t}">
        <div class="code-top bg-${t}">
          <div class="row" style="align-items:center;flex-wrap:wrap;gap:8px">
            <span class="code-pill fg-${t}">${esc(c.code)}</span>
            ${c.kinds.map((k) => `<span class="kind kind-${k}">${KIND_LABEL[k]}</span>`).join('')}
          </div>
          <div class="code-title">${esc(d.title)}</div>
          <div class="small muted">${esc(d.sub)}${c.module && c.module !== 'Engine' ? ' · ' + esc(c.module) : ''}</div>
        </div>
        <div class="code-body">
          <div class="safe ${okSafe ? 'ok' : 'bad'}"><span class="badge sm ${okSafe ? 'b-green' : 'b-red'}" aria-hidden="true">${okSafe ? '✓' : '!'}</span><span>${esc(d.safe)}</span></div>
          <div class="body" style="font-size:19px">${esc(d.detail)}</div>
          ${fixes.length ? causesBox(c.code, fixes) : ''}
          ${checklistFor(c.code) ? fixButton(c.code) : ''}
          ${d.effects && d.effects.length ? `<div class="affects"><div class="label">What it affects</div>${d.effects
            .map((e) => `<div class="affect"><span class="badge xs ${e.ok ? 'b-green' : 'b-yellow'}" aria-hidden="true">${e.ok ? '✓' : '!'}</span><div><b>${esc(e.name)}</b> <span class="muted">${esc(e.note)}</span></div></div>`)
            .join('')}</div>` : ''}
          ${kind ? `<div class="muted small">${esc(kind)}</div>` : ''}
          ${/^P04(4|5)/.test(c.code) ? evapScore(ui._drives || []) : ''}
          <div class="history-line"><span>${esc(since + driven)}. ${newer ? '<b class="fg-yellow">New codes since then.</b>' : '<b class="fg-green">Steady, not getting worse.</b>'}</span></div>
        </div>
      </div>
      ${fixes.length ? `<button class="btn" style="min-height:64px;font-size:22px" data-act="toggle" data-arg="fix${idx}" aria-expanded="${!!fixOpen}">${fixOpen ? 'Hide possible fixes' : 'Possible fixes' + (n > 1 ? ' for ' + esc(c.code) : '') + ' (' + fixes.length + ')'}</button>` : ''}
      ${fixOpen ? `<div class="stack"><div class="muted">Most likely first. Try them in this order.</div>${fixes
        .map((f, i) => {
          const key = idx + '-' + i;
          const tag = TAGS[f.tag];
          const canMap = !!(f.spot || f.hose);
          return `<div class="item" style="padding:14px 16px"><span class="num">${i + 1}</span><div class="stack6" style="flex:1;min-width:0">
            <div class="item-name">${esc(f.name)}</div><div class="item-note">${esc(f.note)}</div>
            ${tried[f.name] ? `<span class="tag tried-tag">${tried[f.name].fixed ? '✓ Fixed it' : '✕ Didn\'t help'}, ${esc(dayName(tried[f.name].at))}</span>` : ''}
            ${tag ? `<span class="tag" style="border-color:${tag.color};color:${tag.color}">${esc(tag.label)}</span>` : ''}
            ${canMap ? `<button class="btn outline auto" data-act="map" data-arg="${key}">${ui.map === key ? 'Hide picture' : 'Show me where'}</button>` : ''}
            ${canMap && ui.map === key ? `<div style="margin-left:-46px">${carMap(f)}</div>` : ''}
          </div></div>`;
        })
        .join('')}</div>` : ''}`;
    })
    .join('');
  const ff = scan.freeze;
  return `${back()}
    <div class="code-banner t-${tone}"><span class="cb-icon">${ICON.engine('#000')}</span><div><div class="cb-title">${n} code${n > 1 ? 's' : ''} found</div><div class="cb-sub">${scan.mil ? 'Engine light is on' : 'Engine light is off'} · checked ${esc(when(scan.at))}</div></div></div>
    ${cleared}
    ${blocks}
    <div class="pair">${ff ? `<button class="btn outline" data-act="toggle" data-arg="freeze" aria-expanded="${!!ui.freeze}">Engine snapshot</button>` : ''}<a class="btn outline" href="#/selftests">Self-tests</a></div>
    ${ff ? `
      ${ui.freeze ? `<div class="snap"><div class="muted small" style="grid-column:span 2">When ${esc(ff.code)} set:</div>
        ${[['Car speed', ff.speed != null ? speed(ff.speed) : null], ['Engine temp', ff.coolant != null ? temp(ff.coolant) + (ff.coolant < 50 ? ' · cold' : '') : null], ['Outside air', ff.ambient != null ? temp(ff.ambient) : null], ['Fuel level', ff.fuel != null ? Math.round(ff.fuel) + '%' : null], ['Engine speed', ff.rpm != null ? Math.round(ff.rpm).toLocaleString() + ' RPM' : null], ['Engine load', ff.load != null ? Math.round(ff.load) + '%' : null], ['Fuel trim B1', ff.stftB1 != null ? `${ff.stftB1.toFixed(0)}% / ${ff.ltftB1.toFixed(0)}%` : null]]
          .filter((r) => r[1] != null)
          .map((r) => `<div class="snap-tile"><div class="l">${r[0]}</div><div class="v">${esc(r[1])}</div></div>`)
          .join('')}</div>` : ''}` : ''}
    <a class="big-btn" style="min-height:84px;font-size:26px" href="#/help">What's wrong? Ask for help</a>
    ${ui.askClear ? `<div class="notice bg-red" style="border-color:var(--red);font-weight:400"><div style="font-size:23px;font-weight:700" class="fg-red">Before you clear the codes</div>
        <div style="margin:8px 0 12px">The light will come back if the problem is still there. The car also forgets its self-test results for a while.</div>
        <div class="row"><button class="btn danger" data-act="doClear">Yes, clear it</button><button class="btn quiet" style="border-color:#fff;color:#fff" data-act="cancelClear">Cancel</button></div></div>`
      : `<button class="btn quiet" style="min-height:60px" data-act="startClear">Clear the codes and turn off the light</button>`}`;
}

const KIND_LABEL = { stored: 'Confirmed', pending: 'Pending', permanent: 'Permanent' };

function askBox(label, placeholder) {
  const a = ui.helpAnswer;
  return `<div class="card ask-card">
    <label for="q" class="ask-label">${esc(label)}</label>
    <div class="ask-row"><input id="q" class="input" value="${esc(ui.helpQ || '')}" placeholder="${esc(placeholder)}" enterkeyhint="send"><button class="btn" style="width:auto;min-width:88px" data-act="ask">Ask</button></div>
    ${ui.helpLoading ? '<div class="muted">Thinking it over…</div>' : ''}
    ${ui.helpQ && a && a.answer && !ui.helpLoading ? `<div class="answer">${esc(a.answer)}</div><div class="small muted">${a.source === 'claude' ? 'Best guess from your car\'s data. Not a replacement for a mechanic.' : 'Practice answer from the app\'s built-in code list.'}</div>` : ''}
  </div>`;
}

function verdictCard(tone, word, headline, body) {
  return `<div class="card t-${tone}"><div class="verdict bg-${tone}"><span class="badge" aria-hidden="true">${SYMBOL[tone]}</span><div class="word fg-${tone}">${esc(word)}</div></div>
    <div class="verdict-body"><div class="headline">${esc(headline)}</div><div class="body">${esc(body)}</div></div></div>`;
}

const learningNote = (drives) => {
  const l = learningState(drives);
  return l.done ? '' : `Still learning what's normal for this car (day ${l.day} of ${l.of}). The green band appears once it knows.`;
};

async function battery({ drives, scan }) {
  const st = batteryStatus(drives);
  const tab = ui.batteryTab || 'crank';
  const T = {
    crank: { label: 'Starting', p: st.parts.crank, min: 9.0, max: 11.4, unit: 'Volts while starting' },
    idle: { label: 'Parked, engine on', p: st.parts.idle, min: 12.8, max: 15.2, unit: 'Volts at idle' },
    drive: { label: 'Driving', p: st.parts.drive, min: 12.0, max: 15.0, unit: 'Volts while driving' },
  };
  const m = T[tab];
  const p = m.p;
  const tone = p.tone;
  const msgs = {
    crank: {
      green: ['Normal', 'Starting power is steady', 'The battery dips about the same amount every time the engine starts. That is what a healthy battery does.'],
      yellow: ['Getting weaker', 'Starting power is dropping', 'For the last few weeks the battery has dipped lower each time the engine starts. Batteries often fade like this before they fail. Get a free battery test soon.'],
      red: ['Weak', 'Starting voltage is very low', 'The battery is close to not starting the car. Get it tested and likely replaced soon. Clean the terminals too.'],
      gray: ['Not checked yet', 'No starts recorded yet', 'Connect the app before starting the engine. It measures how far the battery dips while cranking.'],
    },
    idle: {
      green: ['Normal', 'Charging at idle looks normal', 'When the car sits with the engine running, the alternator keeps the battery charged as usual.'],
      yellow: ['Check charging', 'Idle charging is different than usual', p.dir < 0 ? 'Voltage at idle is lower than this car normally shows. The alternator or belt may be getting weak.' : 'Voltage at idle is higher than usual. The voltage regulator in the alternator may be off.'],
      red: ['Problem', 'Charging voltage is out of range', 'The alternator is not charging properly. Get the charging system tested.'],
      gray: ['Not checked yet', 'No idle readings yet', 'Needs a drive with the app connected.'],
    },
    drive: {
      green: ['Normal', 'Charging while driving looks normal', 'Voltage moves up and down while driving. That is on purpose: Nissan lowers charging when it can, to save fuel.'],
      yellow: ['Check charging', 'Driving voltage is different than usual', 'Charging while driving is outside what this car normally does. Keep an eye on it.'],
      red: ['Problem', 'Charging voltage is out of range', 'The alternator is not charging properly. Get the charging system tested.'],
      gray: ['Not checked yet', 'No driving readings yet', 'Needs a drive with the app connected.'],
    },
  }[tab][tone];
  const parts = electricalParts(drives, scan);
  const bs = batteryStrength(drives);
  return `${back()}
    <div class="stack6"><div class="eyebrow">Battery, starter and alternator</div><h1>Electrical monitoring</h1></div>
    ${bs ? `<section class="hero t-${bs.tone}" style="gap:10px"><div class="label-sm">Battery check</div>
      <div class="row"><span class="hero-dot" aria-hidden="true">${SYMBOL[bs.tone]}</span><div class="stack6"><h1 style="font-size:30px">Battery is ${esc(bs.word.toLowerCase())}</h1>
      <div class="hero-sub">Starting: ${bs.crank.toFixed(1)} V${bs.rest != null ? ` · Car off: ${bs.rest.toFixed(1)} V` : ''}</div></div></div>
      ${bs.winter ? `<div class="body" style="font-size:19px"><b>Winter:</b> ${esc(bs.winter)}</div>` : ''}</section>` : ''}
    <div class="tabs">${Object.entries(T).map(([k, t]) => `<button class="tab" data-act="tab" data-arg="${k}" aria-pressed="${k === tab}">${esc(t.label)}</button>`).join('')}</div>
    <div class="card t-${tone}" style="padding:16px 18px;gap:8px"><div class="card-word fg-${tone}" style="font-size:20px">${esc(msgs[0])}</div><div class="headline">${esc(msgs[1])}</div><div class="body" style="font-size:19px">${esc(msgs[2])}</div>
      ${p.now != null ? `<div class="muted">Lately: ${p.now.toFixed(1)} V${p.band ? ` · normal for this car: ${p.band.lo.toFixed(1)} to ${p.band.hi.toFixed(1)} V` : ''}</div>` : ''}</div>
    ${p.series.length ? lineChart({ points: p.series, band: p.band, min: m.min, max: m.max, fmt: (v) => v.toFixed(1) + 'V', unitLabel: m.unit, label: `${m.unit} over time. Lately ${p.now?.toFixed(1)} volts.` }) : ''}
    <div class="small muted" style="font-size:17px;line-height:1.4">${learningNote(drives) || 'The green band is what\'s normal for <b>this</b> Maxima, learned from its first 2 weeks of driving. Nissan changes charging on purpose to save fuel, so we compare the car to itself.'}</div>
    <div class="stack"><h2>Electrical parts we watch</h2>
      <div class="small muted" style="font-size:17px">Parts known to wear out on this Maxima that the app can measure.</div>
      ${parts.map((o) => `<div class="item"><span class="badge sm b-${o.tone}" aria-hidden="true">${SYMBOL[o.tone]}</span><div class="stack6" style="gap:2px"><div class="item-name">${esc(o.name)}</div><div class="item-note">${esc(o.note)}</div><div class="small muted">Watching: ${esc(o.what.toLowerCase())}</div></div></div>`).join('')}
      <div class="small muted" style="font-size:16px">Not readable yet: the ABS and airbag modules. Those need Nissan-specific requests.</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

function weekly(drives, key, weeks = 8) {
  const out = [];
  const now = Date.now();
  for (let w = weeks - 1; w >= 0; w--) {
    const a = now - (w + 1) * 7 * 86400000;
    const b = now - w * 7 * 86400000;
    const vals = drives.filter((d) => d.at >= a && d.at < b && d[key] != null).map((d) => d[key]);
    out.push({ label: w ? w + 'w' : 'Now', v: vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null });
  }
  return out;
}

async function cooling({ drives }) {
  const st = coolingStatus(drives);
  const { warm, run, max } = st.parts;
  const monthMax = drives.filter((d) => d.at > Date.now() - 30 * 86400000 && d.maxTemp != null).reduce((m, d) => Math.max(m, d.maxTemp), -99);
  const word = (p) => (p.tone === 'green' ? 'normal' : p.tone === 'gray' ? '' : p.tone === 'red' ? 'too high' : 'unusual');
  const headline = st.tone === 'green' ? 'Temperature is normal' : st.tone === 'gray' ? 'No readings yet' : st.word;
  const body =
    st.tone === 'green' && warm.now
      ? `Warms up in about ${Math.round(warm.now)} minutes and holds steady at ${temp(run.now)}, same as always.`
      : st.reason;
  const bars = weekly(drives, 'warmupMin');
  return `${back()}
    <div class="stack6"><div class="eyebrow">Engine cooling</div><h1>Engine cooling</h1></div>
    ${verdictCard(st.tone, st.tone === 'green' ? 'Good' : st.word, headline, body)}
    <div class="stack"><h2>Warm-up time, last 8 weeks</h2>
      ${barChart({ bars, band: warm.band, min: 0, max: 12, unitLabel: 'Minutes to warm up', label: 'Minutes to warm up each week.' })}
      <div class="table">
        <div class="tr"><span>Running temperature</span><b class="fg-${run.tone}">${run.now != null ? temp(run.now) + (word(run) ? ' · ' + word(run) : '') : '–'}</b></div>
        <div class="tr"><span>Hottest this month</span><b class="fg-${max.tone}">${monthMax > -99 ? temp(monthMax) + (word(max) ? ' · ' + word(max) : '') : '–'}</b></div>
        <div class="tr"><span>Warm-up time</span><b class="fg-${warm.tone}">${warm.now != null ? Math.round(warm.now) + ' min' + (word(warm) ? ' · ' + word(warm) : '') : '–'}</b></div>
      </div>
      ${run.series.length ? `<h2 style="margin-top:8px">Running temperature</h2>${lineChart({ points: run.series.map((p) => ({ at: p.at, v: toTemp(p.v) })), band: run.band && { lo: toTemp(run.band.lo), hi: toTemp(run.band.hi) }, min: toTemp(80), max: toTemp(110), fmt: (v) => Math.round(v) + '°', unitLabel: 'Running temperature (' + tempUnit() + ')', label: 'Running temperature over time' })}` : ''}
      ${(() => {
        const m = evaluate(drives, 'misfireTotal');
        return m.series.length >= 2 ? `<h2 style="margin-top:8px">Misfires per drive, over time</h2>${lineChart({ points: m.series, band: m.band, min: 0, max: Math.max(10, ...m.series.map((p) => p.v)), fmt: (v) => Math.round(v), unitLabel: 'Total misfires on each drive', label: 'Misfires per drive over time' })}` : '';
      })()}
      ${(() => {
        const c1 = evaluate(drives, 'catB1'), c2 = evaluate(drives, 'catB2');
        const w = (c) => (c.now == null ? '–' : c.now <= 0 ? 'Failing its test' : c.tone === 'yellow' ? 'Getting closer to failing' : 'Passing, plenty of room');
        return c1.now == null && c2.now == null ? '' : `<h2 style="margin-top:8px">Catalytic converters</h2><div class="table">
          <div class="tr"><span>Bank 1 (back)</span><b class="fg-${c1.tone}">${w(c1)}</b></div>
          <div class="tr"><span>Bank 2 (front)</span><b class="fg-${c2.tone}">${w(c2)}</b></div></div>
          <div class="small muted">From the car's own self-test. "Room" shrinks slowly as a converter wears out.</div>`;
      })()}
      ${learningNote(drives) ? `<div class="muted">${esc(learningNote(drives))}</div>` : ''}
    </div>
    <div class="stack"><h2>Watch for</h2>
      <div class="bullet">The temperature needle goes higher than usual</div>
      <div class="bullet">Steam or a sweet smell from the front of the car</div>
      <div class="bullet">A puddle of green, pink or blue liquid under the car</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

async function fuel({ drives, scan }) {
  const st = fuelStatus(drives, scan);
  const { t1, t2, perCyl, mis } = st.parts;
  const total = perCyl ? perCyl.reduce((s, c) => s + (c.last || 0), 0) : null;
  const trimWord = (p) => (p.tone === 'gray' ? '–' : p.tone === 'green' ? 'Normal' : (p.now > 0 ? 'Lean ' : 'Rich ') + `(${p.now > 0 ? '+' : ''}${p.now.toFixed(0)}%)`);
  const misTone = total == null ? 'gray' : total > 30 ? 'red' : total >= 10 ? 'yellow' : 'green';
  const body = st.tone === 'green' ? 'Mode 6 misfire counts are near zero on all 6 cylinders, and the fuel mixture is where it usually is.' : st.reason;
  return `${back()}
    <div class="stack6"><div class="eyebrow">Fuel and spark</div><h1>Fuel and spark</h1></div>
    ${verdictCard(st.tone, st.word, st.tone === 'green' ? 'No misfires' : st.word, body)}
    <div class="stack"><h2>Misfires per cylinder, last drive</h2>
      ${perCyl ? barChart({ bars: perCyl.map((c) => ({ label: String(c.cyl), v: c.last || 0, color: (c.last || 0) >= 10 ? '#FF5A52' : '#6CB4FF' })), band: { lo: 0, hi: 5 }, min: 0, max: Math.max(10, ...perCyl.map((c) => c.last || 0)), unitLabel: 'Misfires counted', label: 'Misfires per cylinder on the last drive: ' + perCyl.map((c) => 'cylinder ' + c.cyl + ' ' + (c.last || 0)).join(', ') }) : '<div class="muted">Tap "Check my car" to read the misfire counts.</div>'}
      <div class="small muted">Cylinders 1, 3, 5 are the back row (near the windshield). 2, 4, 6 are the front row.</div>
      <div class="table">
        <div class="tr"><span>Misfires last drive</span><b class="fg-${misTone}">${total == null ? '–' : total + (misTone === 'green' ? ' · normal' : '')}</b></div>
        <div class="tr"><span>Fuel mixture, bank 1</span><b class="fg-${t1.tone}">${trimWord(t1)}</b></div>
        <div class="tr"><span>Fuel mixture, bank 2</span><b class="fg-${t2.tone}">${trimWord(t2)}</b></div>
      </div>
      ${t1.series.length ? `<h2 style="margin-top:8px">Long-term fuel trim, bank 1</h2>${lineChart({ points: t1.series, band: t1.band, min: -20, max: 20, fmt: (v) => (v > 0 ? '+' : '') + Math.round(v) + '%', unitLabel: 'Fuel added (+) or cut (−) by the ECM', label: 'Long-term fuel trim bank 1 over time' })}` : ''}
      ${learningNote(drives) ? `<div class="muted">${esc(learningNote(drives))}</div>` : ''}
    </div>
    <div class="stack"><h2>Watch for</h2>
      <div class="bullet">The car shakes or stumbles, mostly when stopped</div>
      <div class="bullet">The engine light starts flashing (pull over safely)</div>
      <div class="bullet">The car feels weak when you press the gas</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

async function economy({ drives }) {
  const st = economyStatus(drives);
  const e = st.part;
  const imp = store.settings().units === 'imperial';
  const conv = (l) => (imp ? 235.21 / l : l); // L/100 km -> US mpg
  const unit = imp ? 'mpg' : 'L/100 km';
  const fmt = (l) => (l == null ? '–' : imp ? Math.round(conv(l)) + ' mpg' : l.toFixed(1) + ' L/100 km');
  const last = st.drives[st.drives.length - 1];
  const pts = e.series.map((p) => ({ at: p.at, v: conv(p.v) }));
  const band = e.band && (imp ? { lo: conv(e.band.hi), hi: conv(e.band.lo) } : e.band);
  const month = st.drives.filter((d) => d.at > Date.now() - 30 * 86400000);
  const litres = month.reduce((s, d) => s + (d.fuelL || ((d.economy || 0) * (d.distanceKm || 0)) / 100), 0);
  return `${back()}
    <div class="stack6"><div class="eyebrow">Fuel economy</div><h1>Fuel economy</h1></div>
    ${verdictCard(st.tone, st.word, e.now != null ? 'Lately ' + fmt(e.now) : 'No readings yet', st.reason + (e.band ? ` Normal for this car: ${fmt(e.band.lo)} to ${fmt(e.band.hi)}.` : ''))}
    ${pts.length ? lineChart({ points: pts, band, min: imp ? 10 : 6, max: imp ? 35 : 18, fmt: (v) => Math.round(v) + '', unitLabel: unit + ' per drive', label: 'Fuel economy per drive' }) : ''}
    <div class="table">
      <div class="tr"><span>Last drive</span><b>${last ? fmt(last.economy) : '–'}</b></div>
      <div class="tr"><span>Drives this month</span><b>${month.length}</b></div>
      <div class="tr"><span>Gas used this month (about)</span><b>${month.length ? Math.round(imp ? litres * 0.264 : litres) + (imp ? ' gal' : ' L') : '–'}</b></div>
    </div>
    <div class="small muted" style="font-size:17px;line-height:1.4">Worked out from the engine's air flow sensor, so it's close but not exact. Winter, short trips and idling all use more gas.</div>
    <div class="stack"><h2>If it gets worse, check</h2>
      <div class="bullet">Tire pressure (cold tires lose air in winter)</div>
      <div class="bullet">Engine air filter</div>
      <div class="bullet">Dragging brakes: a wheel that's hotter than the others after a drive</div>
    </div>`;
}

async function maintenance({ drives }) {
  const st = maintStatus(drives);
  const odoBox = `<div class="card ask-card"><label for="odo" class="ask-label">${st.hasOdo ? 'Odometer' : 'Enter the odometer to start'}</label>
    ${st.hasOdo ? `<div class="body">About <b>${st.odo.toLocaleString()} km</b>. Adds up drives the app records.</div>` : '<div class="body">The 2017 Maxima doesn\'t share its odometer, so type it once. The app keeps count after that.</div>'}
    <div class="ask-row"><input id="odo" class="input" inputmode="numeric" placeholder="${st.hasOdo ? 'Correct it, e.g. ' + st.odo : 'e.g. 84200'}"><button class="btn" style="width:auto;min-width:96px" data-act="setOdo">${st.hasOdo ? 'Update' : 'Save'}</button></div></div>`;
  return `${back()}
    <div class="stack6"><div class="eyebrow">Maintenance</div><h1>Maintenance</h1></div>
    ${odoBox}
    <div class="stack">
    ${st.list
      .map((i) => `<div class="item maint t-${i.tone}"><span class="badge sm b-${i.tone}" aria-hidden="true">${SYMBOL[i.tone]}</span><div class="stack6" style="flex:1;gap:4px">
        <div class="item-name">${esc(i.name)}</div><div class="when fg-${i.tone}">${esc(i.when)}</div><div class="item-note">${esc(i.note)}</div>
        ${i.last && !i.last.km ? `<div class="small muted">Never changed yet (original from the factory)</div>` : i.last ? `<div class="small muted">Last done ${esc(dayName(i.last.at))}${i.last.km ? ' at ' + i.last.km.toLocaleString() + ' km' : ''}</div>` : ''}
        ${ui.doneAsk === i.id ? `<div class="row"><button class="btn" style="min-height:48px;font-size:18px" data-act="done" data-arg="${i.id}">Yes, done today</button><button class="btn quiet" style="min-height:48px;font-size:18px" data-act="doneCancel">Cancel</button></div>`
          : `<button class="btn outline auto" data-act="doneAsk" data-arg="${i.id}">Mark as done</button>`}
      </div></div>`)
      .join('')}
    </div>
    <div class="small muted" style="font-size:16px">Based on Nissan's schedule for the 2017 Maxima. Check the owner's manual for anything not listed.</div>`;
}

async function modules() {
  return `${back()}
    <div class="stack6"><div class="eyebrow">Brakes, airbags, transmission</div><h1>Brakes and airbags</h1></div>
    ${verdictCard('gray', 'Not checked yet', "We can't read these yet", 'The ABS and airbag modules need Nissan-specific requests. We still have to test them on the car.')}
    <div class="stack"><h2>What we can tell you now</h2>
      <div class="table"><div class="tr"><span>ABS brake light</span><b>Check dashboard</b></div><div class="tr"><span>Airbag light</span><b>Check dashboard</b></div></div>
      <a class="btn outline" href="#/cvt">Transmission (CVT) has its own page ›</a>
      <div class="muted" style="font-size:17px">For now, look at the dashboard after starting the car. The ABS and airbag lights should go off within a few seconds. CVT codes that affect emissions do show up under Engine light.</div>
    </div>
    <div class="stack"><h2>Watch for</h2>
      <div class="bullet">The ABS, brake or airbag light stays on</div>
      <div class="bullet">The brake pedal feels soft or goes too far down</div>
      <div class="bullet">The car jerks, slips or hesitates when speeding up</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

// ---------------- transmission (CVT) ----------------
// Practice mode keeps its own test results, so pretend answers never switch on real-car readings.
const nk = (k) => (store.settings().practice ? 'p_' : '') + k;
const nset = (k, v) => store.saveSettings({ [nk(k)]: v });
const nget = (k) => store.settings()[nk(k)];
const tireSpec = () => {
  const p = parseFloat(store.settings().tirePsi);
  return p > 15 && p < 60 ? p * 6.894757 : TIRE_SPEC_KPA;
};
const psi = (k) => (k == null ? '–' : Math.round(toPsi(k)) + ' psi');

async function cvt({ drives, scan }) {
  const setUp = car.nissan.cvt;
  const st = transmissionStatus(drives, scan, setUp);
  const { run, max, slip } = st.parts;
  const monthMax = drives.filter((d) => d.at > Date.now() - 30 * 86400000 && d.cvtMax != null).reduce((m, d) => Math.max(m, d.cvtMax), -99);
  const word = (p) => (p.tone === 'green' ? 'normal' : p.tone === 'gray' ? '' : p.tone === 'red' ? 'too high' : 'unusual');
  const body = st.tone === 'green' && run.now != null ? `The fluid runs at about ${temp(run.now)} on a normal drive, same as always. Fluid wear is at ${Math.round((st.wear || 0) * 100)}% of Nissan's limit.` : st.reason;
  const wearPct = st.wear == null ? null : Math.min(100, Math.round(st.wear * 100));
  return `${back()}
    <div class="stack6"><div class="eyebrow">Transmission</div><h1>Transmission (CVT)</h1></div>
    ${verdictCard(st.tone, st.word, st.tone === 'green' ? 'Transmission looks healthy' : st.tone === 'gray' ? 'No readings yet' : st.word, body)}
    ${!setUp ? `<a class="btn" href="#/nissan">Turn on transmission readings</a>` : ''}
    ${wearPct != null ? `<div class="card t-${wearPct >= 100 ? 'red' : wearPct >= 70 ? 'yellow' : 'green'}" style="padding:16px 18px;gap:8px"><div class="label-sm">Fluid wear</div>
      <div class="headline">${wearPct}% used up</div>
      <div class="bar" role="img" aria-label="Fluid wear ${wearPct} percent"><div style="width:${Math.max(2, wearPct)}%"></div></div>
      <div class="body" style="font-size:18px">Nissan's computer keeps count of how hard the fluid has worked. It counts faster when the fluid runs hot. Plan a fluid change when it gets close to 100%. Counter: ${st.deg.toLocaleString()} of about ${CVT_DEG_LIMIT.toLocaleString()}.</div></div>` : ''}
    <div class="stack"><h2>Fluid temperature</h2>
      <div class="table">
        <div class="tr"><span>Normal driving</span><b class="fg-${run.tone}">${run.now != null ? temp(run.now) + (word(run) ? ' · ' + word(run) : '') : '–'}</b></div>
        <div class="tr"><span>Hottest this month</span><b class="fg-${max.tone}">${monthMax > -99 ? temp(monthMax) + (word(max) ? ' · ' + word(max) : '') : '–'}</b></div>
        <div class="tr"><span>Slip at highway speed</span><b class="fg-${slip.tone}">${slip.now != null ? slip.now.toFixed(1) + '%' + (word(slip) ? ' · ' + word(slip) : '') : '–'}</b></div>
      </div>
      ${run.series.length >= 2 ? lineChart({ points: run.series.map((p) => ({ at: p.at, v: toTemp(p.v) })), band: run.band && { lo: toTemp(run.band.lo), hi: toTemp(run.band.hi) }, min: toTemp(50), max: toTemp(120), fmt: (v) => Math.round(v) + '°', unitLabel: 'Fluid temperature on each drive (' + tempUnit() + ')', label: 'Transmission fluid temperature over time' }) : ''}
      ${learningNote(drives) ? `<div class="muted">${esc(learningNote(drives))}</div>` : ''}
    </div>
    <div class="stack"><h2>Why we watch this</h2>
      <div class="body" style="font-size:18px">Nissan CVTs wear out mostly from heat and old fluid. Keeping the fluid fresh and not letting it run hot is the best way to make the transmission last.</div>
    </div>
    <div class="stack"><h2>Watch for</h2>
      <div class="bullet">A shudder or shake when pulling away slowly</div>
      <div class="bullet">A whining or humming sound that rises with speed</div>
      <div class="bullet">The engine revs up but the car is slow to speed up</div>
      <div class="bullet">The car suddenly feels weak (the transmission protecting itself when hot)</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

// ---------------- tire pressure ----------------
async function tires({ drives }) {
  const setUp = !!car.nissan.tires;
  const st = tireStatus(drives, setUp, tireSpec());
  const by = Object.fromEntries(st.tires.map((t) => [t.key, t]));
  const tile = (k) => {
    const t = by[k];
    const tone = t.now == null ? 'gray' : st.low === t && st.tone !== 'green' ? st.tone : t.tone === 'red' ? 'red' : 'green';
    return `<div class="card t-${tone}" style="padding:12px;gap:2px;align-items:center;text-align:center"><div class="small muted">${esc(t.name)}</div><div style="font-size:30px;font-weight:700" class="fg-${tone}">${psi(t.now)}</div></div>`;
  };
  const pick = ui.tireKey || (st.low ? st.low.key : 'tireFL');
  const sel = by[pick];
  return `${back()}
    <div class="stack6"><div class="eyebrow">Tires</div><h1>Tire pressure</h1></div>
    ${verdictCard(st.tone, st.word, st.tone === 'green' ? 'Tires look good' : st.tone === 'gray' ? 'No readings yet' : st.tone === 'red' ? 'A tire is very low' : 'One tire needs a look', st.reason)}
    ${!setUp ? `<a class="btn" href="#/nissan">Turn on tire readings</a>` : ''}
    <div class="small muted" style="text-align:center">Front of the car</div>
    <div class="grid2">${tile('tireFL')}${tile('tireFR')}${tile('tireRL')}${tile('tireRR')}</div>
    <div class="small muted" style="font-size:17px">From the start of each drive, when the tires are cold. The door sticker says ${Math.round(toPsi(tireSpec()))} psi.</div>
    ${st.tires.some((t) => t.series.length >= 2) ? `<div class="stack"><h2>Over time</h2>
      <div class="tabs">${TIRES.map(([k, n]) => `<button class="tab" data-act="tireKey" data-arg="${k}" aria-pressed="${k === pick}">${esc(n)}</button>`).join('')}</div>
      ${sel.series.length >= 2 ? lineChart({ points: sel.series.map((p) => ({ at: p.at, v: toPsi(p.v) })), band: sel.band && { lo: toPsi(sel.band.lo), hi: toPsi(sel.band.hi) }, min: 20, max: 40, fmt: (v) => Math.round(v) + '', unitLabel: sel.name + ' tire (psi)', label: sel.name + ' tire pressure over time' }) : '<div class="muted">Needs a few drives.</div>'}
      <div class="small muted">A tire that slowly slides down while the others stay put usually has a nail or a leaky valve.</div></div>` : ''}
    <div class="stack"><h2>Good to know</h2>
      <div class="bullet">Tires lose about 1 psi for every 10°F (5°C) drop in temperature. All four dropping together on a cold morning is normal.</div>
      <div class="bullet">Fill to the number on the sticker inside the driver's door, not the number on the tire.</div>
    </div>`;
}

// ---------------- test the Nissan modules on the car ----------------
async function nissanTest() {
  const s = { cvtOk: nget('cvtOk'), tireProfile: nget('tireProfile') };
  const p = nget('lastProbe');
  const connected = car.state === 'connected';
  const intro = `<div class="card" style="padding:16px 18px;gap:8px"><div class="headline">How to run it</div>
    <div class="steps-sm">
      <div class="row"><span class="num">1</span><span>Park the car and start the engine. Leave it in Park.</span></div>
      <div class="row"><span class="num">2</span><span>Tap the button below. It takes about 20 seconds.</span></div>
      <div class="row"><span class="num">3</span><span>Answer the two questions it asks.</span></div>
    </div></div>`;
  if (!p) {
    return `${back('#/settings', 'Settings')}
      <div class="stack6"><div class="eyebrow">Advanced</div><h1>Test transmission and tires</h1>
      <div class="muted" style="font-size:17px">Nissan doesn't publish how to read these, so the app asks the transmission and body computers a few questions and checks that the answers make sense.</div></div>
      ${intro}
      <button class="btn" data-act="probe" ${car.busy ? 'disabled' : ''}>${connected ? 'Run the test' : 'Connect and run the test'}</button>`;
  }
  const c = p.cvt || {};
  const cand = (p.tires || [])[ui.tireCand || 0];
  const tcmAnswered = Object.values(p.answers.tcm || {}).some(Boolean);
  const bcmAnswered = Object.values(p.answers.bcm || {}).some(Boolean);
  const cvtLooks = c.temp != null;
  const cvtBox = s.cvtOk
    ? `<div class="card t-green" style="padding:16px 18px;gap:8px"><div class="headline">Transmission readings are on</div><div class="body">Fluid temperature and wear are saved with every drive.</div><button class="btn quiet" data-act="cvtOff">Turn off</button></div>`
    : cvtLooks
      ? `<div class="card t-yellow" style="padding:16px 18px;gap:8px"><div class="headline">Do these look right?</div>
        <div class="table">
          <div class="tr"><span>Fluid temperature</span><b>${temp(c.temp)}</b></div>
          <div class="tr"><span>Engine coolant</span><b>${p.live && p.live.coolant != null ? temp(p.live.coolant) : '–'}</b></div>
          <div class="tr"><span>Fluid wear counter</span><b>${c.deg != null ? c.deg.toLocaleString() : '–'}</b></div>
          <div class="tr"><span>Gear ratio</span><b>${c.ratio != null ? c.ratio.toFixed(2) : '–'}</b></div>
        </div>
        <div class="body" style="font-size:18px">After a 20-minute drive, the fluid should be close to the engine coolant temperature, about 70 to 90°C (160 to 195°F). Right after a cold start it should be close to the outside temperature.</div>
        <div class="row"><button class="btn" data-act="cvtYes">Yes, looks right</button><button class="btn quiet" data-act="cvtNo">No</button></div></div>`
      : `<div class="card t-gray" style="padding:16px 18px;gap:8px"><div class="headline">${tcmAnswered ? 'The transmission answered, but in a layout we don\'t know yet' : 'The transmission computer didn\'t answer'}</div>
        <div class="body">${tcmAnswered ? 'Copy the results below and send them to Claude so it can work out the layout for this car.' : 'Make sure the engine is running, then try again. If it still doesn\'t answer, copy the results and send them to Claude.'}</div></div>`;
  const tireBox = s.tireProfile
    ? `<div class="card t-green" style="padding:16px 18px;gap:8px"><div class="headline">Tire readings are on</div><div class="body">Each tire's pressure is saved at the start of every drive.</div><button class="btn quiet" data-act="tireOff">Turn off</button></div>`
    : cand
      ? `<div class="card t-yellow" style="padding:16px 18px;gap:8px"><div class="headline">Do these match the tire pressures on your dashboard?</div>
        <div class="small muted" style="text-align:center">Front</div>
        <div class="grid2">${['Front left', 'Front right', 'Rear left', 'Rear right'].map((n, i) => `<div class="card" style="padding:10px;text-align:center;align-items:center;gap:0"><div class="small muted">${n}</div><div style="font-size:26px;font-weight:700">${psi(cand.kpa[i])}</div></div>`).join('')}</div>
        <div class="body" style="font-size:18px">On the dashboard, use the screen between the gauges to show tire pressure. They should match within 1 psi.</div>
        <div class="row"><button class="btn" data-act="tireYes">Yes, they match</button><button class="btn quiet" data-act="tireNo">No</button></div>
        <div class="small muted">Guess ${(ui.tireCand || 0) + 1} of ${p.tires.length}</div></div>`
      : `<div class="card t-gray" style="padding:16px 18px;gap:8px"><div class="headline">${bcmAnswered ? 'Couldn\'t find the tire pressures yet' : 'The body computer didn\'t answer'}</div>
        <div class="body">Copy the results below and send them to Claude to work out where this car keeps them.</div></div>`;
  return `${back('#/settings', 'Settings')}
    <div class="stack6"><div class="eyebrow">Advanced</div><h1>Test transmission and tires</h1>
    <div class="muted" style="font-size:17px">Last test ${esc(when(p.at))}.</div></div>
    <h2>Transmission (CVT)</h2>${cvtBox}
    <h2>Tire pressure</h2>${tireBox}
    <button class="btn outline" data-act="probe" ${car.busy ? 'disabled' : ''}>Run the test again</button>
    <button class="btn outline" data-act="copyProbe">${ui.copied ? 'Copied ✓' : 'Copy the results to send to Claude'}</button>
    <button class="btn quiet" data-act="toggle" data-arg="showProbe">${ui.showProbe ? 'Hide raw answers' : 'Show raw answers'}</button>
    ${ui.showProbe ? `<div class="log">${esc(probeReport(p))}</div>` : ''}`;
}

const CHIPS = ['After remote start', 'On cold mornings', 'After filling up gas', 'On the highway', 'When idling', 'After rain or a car wash'];

function describePanel() {
  const n = notes().length;
  return `<section class="card describe">
    <div class="row" style="gap:12px"><span class="describe-icon" aria-hidden="true">${ICON.help}</span><h2 style="font-size:24px">Tell me what's happening</h2></div>
    <div class="muted">When does the light come on? Any sounds, smells or shaking? The more you say, the better the answer.</div>
    <textarea id="desc" class="input textarea" rows="3" placeholder="Example: The engine light comes on mostly after I use remote start.">${esc(ui.draft || '')}</textarea>
    <div class="label-sm">When does it happen? Tap to add</div>
    <div class="chips">${CHIPS.map((c) => `<button class="chip-btn" data-act="chip" data-arg="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <button class="btn describe-go" data-act="ask">Get an answer</button>
    ${n ? `<a class="more" href="#/help">${n === 1 ? '1 thing' : n + ' things'} you've told me so far ›</a>` : ''}
  </section>`;
}

function answerBlock(a) {
  return `<div class="card answer-card">
    ${a.answer ? `<div class="answer-lead">${esc(a.answer)}</div>` : ''}
    <div class="answer-sum">${esc(a.summary)}</div>
    ${a.causes && a.causes.length ? `<div class="label-sm">Possible causes</div>${a.causes
      .map((c, i) => `<div class="cause"><div class="row" style="justify-content:space-between;align-items:baseline;gap:8px"><b>${esc(c.name)}</b><span class="odds odds${Math.min(i, 2)}">${esc(c.odds)}</span></div>
        <div class="bar"><div style="width:${Math.max(5, Math.min(100, c.pct || 30))}%" class="odds-bar${Math.min(i, 2)}"></div></div><div class="small muted">${esc(c.why)}</div></div>`)
      .join('')}` : ''}
    ${a.steps && a.steps.length ? `<div class="label-sm">What to do next</div>${a.steps.map((st, i) => `<div class="row" style="align-items:flex-start;font-size:19px;line-height:1.4"><span class="num">${i + 1}</span><span>${esc(st)}</span></div>`).join('')}` : ''}
    ${a.followUp ? `<div class="follow"><b>Question for you:</b> ${esc(a.followUp)}</div>` : ''}
  </div>`;
}

async function help({ scan, drives }) {
  const turns = thread();
  if (!turns.length && !ui.helpAnswer && !ui.helpLoading && !ui.helpError && !ui.skipAuto) setTimeout(() => runHelp(''), 0);
  ui.skipAuto = false;
  const n = scan ? uniqueCodes(scan).length : 0;
  const weeks = drives.length ? Math.max(1, Math.round((Date.now() - drives[0].at) / (7 * 86400000))) : 0;
  const myNotes = notes();
  const src = turns.length ? turns[turns.length - 1].a.source : ui.helpAnswer && ui.helpAnswer.source;
  return `${back()}
    <div class="stack6"><h1>Let's figure it out</h1>
      <div class="muted" style="font-size:17px">Looking at: ${n ? (n === 1 ? 'the code' : n + ' codes') + ', the engine snapshot, ' : ''}${weeks ? weeks + ' weeks of history' : 'no history yet'}, what you've tried${myNotes.length ? ' and what you told me' : ''}.</div></div>
    ${turns.map((t) => `${t.q ? `<div class="bubble">${esc(t.q)}</div>` : ''}${answerBlock(t.a)}`).join('')}
    ${ui.helpLoading ? '<div class="spinner" style="margin:20px auto"></div><div class="muted" style="text-align:center">Thinking it over…</div>' : ''}
    ${ui.helpError ? `<div class="notice bg-red fg-red" style="border-color:var(--red)">${esc(ui.helpError)}</div>` : ''}
    <div class="card describe">
      <label for="q" style="font-size:21px;font-weight:700">${turns.length ? 'Tell me more, or answer my question' : 'Tell me what\'s happening'}</label>
      <textarea id="q" class="input textarea" rows="3" placeholder="Example: It only happens after remote start, never when I start it myself.">${esc(ui.draft || '')}</textarea>
      <div class="chips">${CHIPS.map((c) => `<button class="chip-btn" data-act="chip" data-arg="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <button class="btn describe-go" data-act="ask" ${ui.helpLoading ? 'disabled' : ''}>Send</button>
    </div>
    ${myNotes.length ? `<div class="stack"><h2>What you've told me</h2><div class="small muted">Saved, and sent with every check so you don't have to repeat it.</div>${myNotes
      .map((x) => `<div class="tried-row"><div style="flex:1">${esc(x.text)} <span class="muted small">· ${esc(dayName(x.at))}</span></div><button class="link-btn" data-act="delNote" data-arg="${x.at}" aria-label="Remove">Remove</button></div>`)
      .join('')}</div>` : ''}
    ${turns.length ? '<button class="btn quiet" data-act="newChat">Start a fresh conversation</button>' : ''}
    <div class="small muted">${src === 'claude' ? 'A best guess from your car\'s data. It does not replace a mechanic. Each answer costs a few cents.' : src === 'practice' ? 'Practice answer from the app\'s built-in list.' : 'Answer from the app\'s built-in list. Deeper answers come once the Claude help service is set up.'}</div>`;
}

// ---- bottom tabs ----
const TABS = [
  ['', 'Home', '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>'],
  ['trips', 'Trips', '<path d="M4 19c3 0 3-6 6-6s3 6 6 6 3-8 4-12"/><circle cx="20" cy="5" r="2"/>'],
  ['help', 'Ask', '<path d="M4 5h16v11H9l-5 4z"/><path d="M10 9.5a2 2 0 1 1 2.5 1.9c-.4.2-.5.5-.5 1"/>'],
  ['live', 'More', '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'],
];
const TAB_OF = { trip: 'trips', settings: 'live', history: 'live' };
function tabBar(name) {
  const cur = TAB_OF[name] ?? (TABS.some((t) => t[0] === name) ? name : '');
  return `<nav class="tabbar" aria-label="Main">${TABS.map(([k, label, path]) => `<a href="#/${k}" class="tab-i${k === cur ? ' on' : ''}" ${k === cur ? 'aria-current="page"' : ''}><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg><span>${label}</span></a>`).join('')}</nav>`;
}

// ---- trips ----
const gasPrice = () => parseFloat(String(store.settings().gasPrice ?? 1.45).replace(',', '.')) || 1.45;
const litres = (d) => d.fuelL ?? (d.economy && d.distanceKm ? (d.economy * d.distanceKm) / 100 : null);
const money = (v) => (v == null ? '–' : '$' + v.toFixed(2));

async function trips({ drives }) {
  const list = [...drives].reverse().filter((d) => d.distanceKm >= 0.5 || d.durationMin >= 2);
  const month = drives.filter((d) => d.at > Date.now() - 30 * 86400000);
  const mKm = month.reduce((a, d) => a + (d.distanceKm || 0), 0);
  const mL = month.reduce((a, d) => a + (litres(d) || 0), 0);
  return `<div class="stack6"><div class="eyebrow">Trips</div><h1>Your drives</h1></div>
    <div class="stat3">
      <div><b>${dist(mKm)}</b><span>Last 30 days</span></div>
      <div><b>${mL ? Math.round(mL) + ' L' : '–'}</b><span>Gas used</span></div>
      <div><b>${mL ? money(mL * gasPrice()) : '–'}</b><span>About</span></div>
    </div>
    ${list.length ? `<div class="rows">${list.slice(0, 40).map((d) => `<a class="row-item trip-row" href="#/trip?${d.at}">
      <div class="ri-text"><div class="ri-top"><span class="ri-title">${esc(dayName(d.at))}, ${esc(new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span></div>
      <div class="ri-sub">${[dist(d.distanceKm || 0), (d.durationMin ?? '–') + ' min', d.economy ? d.economy.toFixed(1) + ' L/100 km' : null].filter(Boolean).map(esc).join(' · ')}</div></div>
      <span class="chev" aria-hidden="true">›</span></a>`).join('')}</div>`
      : `<div class="card" style="padding:18px"><div class="body">No drives yet. Open the app before you start the car and tap <b>Check my car</b>. Each drive saves here by itself.</div></div>`}`;
}

async function trip({ drives }) {
  const at = +(location.hash.split('?')[1] || 0);
  const d = drives.find((x) => x.at === at) || drives[drives.length - 1];
  if (!d) return `${back('#/trips')}<h1>Trip</h1><div class="muted">Not found.</div>`;
  const tr = d.trace || [];
  const k = ui.tripKey || 'speed';
  const KEYS = { speed: ['Speed', (v) => Math.round(toSpeed(v)) + ' ' + speedUnit(), '#38bdf8'], rpm: ['Engine speed', (v) => Math.round(v).toLocaleString() + ' RPM', '#fbbf24'], coolant: ['Engine temp', (v) => temp(v), '#f87171'], throttle: ['Throttle', (v) => Math.round(v) + '%', '#a78bfa'] };
  const vals = tr.map((p) => p[k]).filter((v) => v != null);
  const mn = vals.length ? Math.min(...vals) : null, mx = vals.length ? Math.max(...vals) : null, avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const L = litres(d);
  return `${back('#/trips')}
    <div class="stack6"><div class="eyebrow">Trip</div><h1>${esc(dayName(d.at))}, ${esc(new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</h1></div>
    <div class="stat3"><div><b>${dist(d.distanceKm || 0)}</b><span>Distance</span></div><div><b>${d.durationMin ?? '–'} min</b><span>Time</span></div><div><b>${tr.length ? Math.round(toSpeed(Math.max(...tr.map((p) => p.speed || 0)))) : '–'}</b><span>Top ${esc(speedUnit())}</span></div></div>
    <div class="card trip-card"><div class="label-sm">Gas</div>
      <div class="big-num">${d.economy ? d.economy.toFixed(1) + ' <small>L/100 km</small>' : '–'}</div>
      <div class="row" style="gap:28px"><div><b>${L ? L.toFixed(1) + ' L' : '–'}</b><div class="small muted">Gas used</div></div><div><b>${L ? money(L * gasPrice()) : '–'}</b><div class="small muted">Cost at $${gasPrice().toFixed(2)}/L</div></div></div>
      <div class="small muted">Worked out from the engine's air flow sensor, so it's close but not exact.</div></div>
    <div class="card trip-card"><div class="label-sm">During the drive</div>
      <div class="chips">${Object.entries(KEYS).map(([key, [label]]) => `<button class="chip-btn${key === k ? ' on' : ''}" data-act="tripKey" data-arg="${key}" aria-pressed="${key === k}">${label}</button>`).join('')}</div>
      ${vals.length > 2 ? traceChart(tr, k, KEYS[k][2]) : '<div class="muted">No detail saved for this drive.</div>'}
      ${vals.length ? `<div class="stat3 flat"><div><b>${esc(KEYS[k][1](mn))}</b><span>Lowest</span></div><div><b>${esc(KEYS[k][1](avg))}</b><span>Average</span></div><div><b>${esc(KEYS[k][1](mx))}</b><span>Highest</span></div></div>` : ''}
    </div>
    <div class="table">
      ${d.crankV ? `<div class="tr"><span>Battery while starting</span><b>${d.crankV.toFixed(1)} V</b></div>` : ''}
      ${d.idleV ? `<div class="tr"><span>Charging at idle</span><b>${d.idleV.toFixed(1)} V</b></div>` : ''}
      ${d.runTemp ? `<div class="tr"><span>Running temperature</span><b>${esc(temp(d.runTemp))}</b></div>` : ''}
      ${d.warmupMin ? `<div class="tr"><span>Warm-up time</span><b>${d.warmupMin} min</b></div>` : ''}
      ${d.misfireTotal != null ? `<div class="tr"><span>Misfires</span><b>${d.misfireTotal}</b></div>` : ''}
    </div>`;
}

function traceChart(tr, k, color) {
  const W = 352, H = 200, x0 = 8, x1 = 344, y0 = 10, y1 = 180;
  const pts = tr.filter((p) => p[k] != null);
  const tMax = Math.max(1, pts[pts.length - 1].t);
  const vMax = Math.max(...pts.map((p) => p[k])) * 1.1 || 1, vMin = Math.min(0, ...pts.map((p) => p[k]));
  const X = (t) => x0 + (t / tMax) * (x1 - x0), Y = (v) => y1 - ((v - vMin) / (vMax - vMin)) * (y1 - y0);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p[k]).toFixed(1)}`).join('');
  const mins = Math.round(tMax / 60);
  return `<svg class="trace" viewBox="0 0 ${W} ${H + 22}" role="img" aria-label="${k} during the drive">
    <defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".45"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="${x0}" x2="${x1}" y1="${y0 + f * (y1 - y0)}" y2="${y0 + f * (y1 - y0)}" stroke="#2b3550" stroke-width="1"/>`).join('')}
    <path d="${line}L${X(tMax)},${y1}L${x0},${y1}Z" fill="url(#tg)"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>
    <text x="${x0}" y="${H + 18}" fill="#9aa4bf" font-size="14">Start</text><text x="${x1}" y="${H + 18}" fill="#9aa4bf" font-size="14" text-anchor="end">${mins} min</text></svg>`;
}

// ---- self-tests (readiness monitors) ----
const MON = {
  misfire: ['Misfire check', 'Watches every cylinder for skipping.'],
  fuel: ['Fuel system', 'Checks the fuel mixture control.'],
  components: ['Sensors and parts', 'Checks sensors for broken wires.'],
  catalyst: ['Catalytic converter', 'Checks it still cleans the exhaust.'],
  heatedCatalyst: ['Heated catalyst', ''],
  evap: ['Fuel vapor (EVAP) leak test', 'Pressure-tests the gas tank system. Runs after the car sits overnight.'],
  secondaryAir: ['Secondary air', ''],
  acRefrigerant: ['A/C refrigerant', ''],
  o2: ['Air-fuel sensors', 'Checks the front and rear oxygen sensors.'],
  o2Heater: ['Sensor heaters', 'Checks the heaters inside the oxygen sensors.'],
  egr: ['EGR / valve timing', 'Checks the variable valve timing.'],
};
async function selftests({ scan }) {
  const mon = (scan && scan.monitors) || null;
  const notDone = mon ? mon.filter((m) => !m.done) : [];
  return `${back('#/engine')}
    <div class="stack6"><div class="eyebrow">Engine light</div><h1>Self-tests</h1>
    <div class="muted" style="font-size:17px">The car tests itself while you drive. After codes are cleared, each test has to run again before it counts.</div></div>
    ${!mon ? '<div class="card" style="padding:18px"><div class="body">Tap <b>Check my car</b> to read these.</div></div>' : `
    ${verdictCard(notDone.length ? 'yellow' : 'green', notDone.length ? `${notDone.length} not finished` : 'All finished', notDone.length ? 'Some tests haven\'t finished yet' : 'Every test has finished', notDone.length ? 'Normal right after clearing codes or disconnecting the battery. Keep driving normally. The EVAP test can take a few days, because it needs the car to sit overnight.' : 'The car has finished checking itself. If no codes came back, the earlier problem is fixed.')}
    <div class="rows">${mon.map((m) => `<div class="row-item static"><span class="badge xs ${m.done ? 'b-green' : 'b-yellow'}" aria-hidden="true">${m.done ? '✓' : '…'}</span>
      <div class="ri-text"><div class="ri-top"><span class="ri-title">${esc((MON[m.id] || [m.id])[0])}</span><span class="${m.done ? 'fg-green' : 'fg-yellow'}" style="font-weight:700;white-space:nowrap">${m.done ? 'Finished' : 'Not yet'}</span></div>
      ${(MON[m.id] || [])[1] ? `<div class="ri-sub">${esc(MON[m.id][1])}</div>` : ''}</div></div>`).join('')}</div>
    <div class="small muted">Checked ${esc(when(scan.at))}.</div>`}`;
}

// ---- advanced ----
const GAUGES = [
  ['volts', 'Battery voltage', (v) => v.toFixed(1), 'V', 11, 15.5],
  ['coolant', 'Coolant temp', (v) => temp(v, false), () => tempUnit(), -10, 120],
  ['rpm', 'Engine speed', (v) => Math.round(v).toLocaleString(), 'RPM', 0, 7000],
  ['speed', 'Speed', (v) => Math.round(toSpeed(v)), () => speedUnit(), 0, 160],
  ['stftB1', 'Fuel trim short B1', (v) => (v > 0 ? '+' : '') + v.toFixed(0), '%', -25, 25],
  ['ltftB1', 'Fuel trim long B1', (v) => (v > 0 ? '+' : '') + v.toFixed(0), '%', -25, 25],
  ['stftB2', 'Fuel trim short B2', (v) => (v > 0 ? '+' : '') + v.toFixed(0), '%', -25, 25],
  ['ltftB2', 'Fuel trim long B2', (v) => (v > 0 ? '+' : '') + v.toFixed(0), '%', -25, 25],
  ['o2B1S1', 'O2 sensor B1S1', (v) => v.toFixed(2), 'V', 0, 1],
  ['o2B2S1', 'O2 sensor B2S1', (v) => v.toFixed(2), 'V', 0, 1],
  ['maf', 'Air flow (MAF)', (v) => v.toFixed(1), 'g/s', 0, 150],
  ['timing', 'Timing advance', (v) => v.toFixed(0), '°', -10, 50],
  ['load', 'Engine load', (v) => v.toFixed(0), '%', 0, 100],
  ['fuel', 'Fuel level', (v) => v.toFixed(0), '%', 0, 100],
  ['cvtTemp', 'CVT fluid temp', (v) => temp(v, false), () => tempUnit(), -10, 130],
];

function gaugeHtml() {
  const L = car.live || {};
  return GAUGES.map(([k, label, f, u, lo, hi]) => {
    const v = L[k];
    const unit = typeof u === 'function' ? u() : u;
    const pct = v == null ? 0 : Math.max(2, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    const warn = (k === 'ltftB1' || k === 'ltftB2') && v != null && Math.abs(v) > 10;
    return `<div class="gauge"><div class="l">${esc(label)}</div><div class="v" data-g="${k}">${v == null ? '–' : esc(f(v))}<small> ${esc(unit)}</small></div><div class="bar"><div style="width:${pct.toFixed(0)}%;${warn ? 'background:#FFCC00' : ''}"></div></div></div>`;
  }).join('');
}
function updateLive() {
  const g = document.getElementById('gauges');
  if (g) g.innerHTML = gaugeHtml();
  const r = document.getElementById('rec-time');
  if (r && car.recording) r.textContent = Math.round((Date.now() - car.recording.startAt) / 1000) + 's';
}

async function live({ drives, recordings }) {
  const s = store.settings();
  const connected = car.state === 'connected';
  const sim = car.sim;
  return `<a class="back" href="#/">${ICON.back} Home</a>
    <div class="stack6"><div class="eyebrow" style="font-size:16px">Advanced</div><h1 style="font-size:30px">Live data</h1>
      <div class="small" style="font-weight:700;color:${connected ? '#5EE07F' : '#C7C7CC'}">${connected ? 'Adapter connected · ' + esc(car.transport?.name || '') : car.state === 'connecting' ? 'Connecting…' : car.error ? esc(car.error) : 'Not connected'}</div></div>
    ${connected ? `<div class="row"><button class="btn" style="background:${car.recording ? '#D6332B' : '#6CB4FF'};color:${car.recording ? '#fff' : '#000'}" data-act="record">${car.recording ? 'Stop recording (<span id="rec-time">0s</span>)' : 'Record this drive'}</button><button class="btn quiet" style="width:auto" data-act="disconnect">Disconnect</button></div>`
      : `<button class="btn" data-act="connect">${s.practice ? 'Connect to the practice car' : 'Connect to the adapter'}</button>`}
    ${sim && connected ? `<div class="row"><button class="btn outline" data-act="simStart">Start engine</button><button class="btn outline" data-act="simStop">Stop engine</button></div><div class="small muted">Practice car controls. The battery test runs when the engine starts.</div>` : ''}
    <div class="gauges" id="gauges">${gaugeHtml()}</div>
    <h2>Saved drives</h2>
    ${drives.slice(-6).reverse().map((d) => `<div class="item" style="justify-content:space-between;font-size:17px"><span><b>${esc(when(d.at))}</b><br>${[d.distanceKm ? dist(d.distanceKm) : null, d.crankV ? 'start ' + d.crankV.toFixed(1) + ' V' : null, d.runTemp ? temp(d.runTemp) : null].filter(Boolean).map(esc).join(' · ') || 'Short drive'}</span><span class="muted" style="white-space:nowrap">${d.durationMin ?? '–'} min</span></div>`).join('') || '<div class="muted">None yet.</div>'}
    ${recordings.length ? `<div class="muted">${recordings.length} recorded drive${recordings.length > 1 ? 's' : ''} with full detail saved on this phone.</div>` : ''}
    <a class="btn outline" href="#/history">Scan history</a>
    <a class="btn outline" href="#/settings">Settings</a>`;
}

async function history({ scans }) {
  return `<a class="back" href="#/live">${ICON.back} Live data</a><h1>Scan history</h1>
    ${scans.slice().reverse().map((s) => {
      const codes = uniqueCodes(s);
      return `<div class="item" style="flex-direction:column;gap:4px"><div class="item-name">${esc(when(s.at))}</div><div class="item-note">${codes.length ? codes.map((c) => esc(c.code) + ' ' + esc(describe(c.code).title) + (c.kinds.includes('stored') ? '' : ' (' + c.kinds.join(', ') + ')')).join('<br>') : 'No codes'}</div></div>`;
    }).join('') || '<div class="muted">No scans yet.</div>'}`;
}

async function settingsScreen({ drives }) {
  const s = store.settings();
  const l = learningState(drives);
  return `<a class="back" href="#/live">${ICON.back} Live data</a><h1>Settings</h1>
    <div class="table">
      <label class="setting"><span>Practice mode (pretend car)</span><input type="checkbox" data-set="practice" ${s.practice ? 'checked' : ''}></label>
      ${s.practice ? `<label class="setting"><span>Practice problem</span><select data-set="scenario">${Object.entries(SCENARIOS).map(([k, v]) => `<option value="${k}" ${k === s.scenario ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>` : ''}
      <label class="setting"><span>Gas price ($ per litre)</span><input class="input" style="width:110px;min-height:48px" inputmode="decimal" data-set="gasPrice" value="${esc(String(s.gasPrice ?? 1.45))}"></label>
      <label class="setting"><span>Units</span><select data-set="units"><option value="metric" ${s.units === 'metric' ? 'selected' : ''}>°C, km/h, km</option><option value="imperial" ${s.units === 'imperial' ? 'selected' : ''}>°F, mph, miles</option></select></label>
      <div class="setting"><span>Learning normal ranges</span><b>${l.done ? 'Done' : `Day ${l.day} of ${l.of}`}</b></div>
      <div class="setting"><span>Drives saved</span><b>${drives.length}</b></div>
    </div>
    <h2>Adapter</h2>
    <div class="table">
      <div class="setting"><span>Bluetooth in this browser</span><b>${bleSupported() ? 'Yes' : 'No'}</b></div>
      <div class="setting"><span>Saved adapter</span><b>${esc(s.adapterName || 'None')}</b></div>
      <label class="setting"><span>Show all Bluetooth devices when pairing</span><input type="checkbox" data-set="showAllDevices" ${s.showAllDevices ? 'checked' : ''}></label>
    </div>
    ${s.adapterName ? '<button class="btn quiet" data-act="forget">Forget this adapter</button>' : ''}
    <h2>Transmission and tires</h2>
    <div class="table">
      <div class="setting"><span>CVT readings</span><b>${s.practice || s.cvtOk ? 'On' : 'Not set up'}</b></div>
      <div class="setting"><span>Tire pressure readings</span><b>${s.practice || s.tireProfile ? 'On' : 'Not set up'}</b></div>
      <label class="setting"><span>Door sticker tire pressure (psi)</span><input class="input" style="width:90px;min-height:48px" inputmode="numeric" data-set="tirePsi" value="${esc(String(s.tirePsi ?? 33))}"></label>
    </div>
    <a class="btn outline" href="#/nissan">Test transmission and tires</a>
    <button class="btn outline" data-act="toggle" data-arg="showLog">${ui.showLog ? 'Hide adapter log' : 'Show adapter log'}</button>
    ${ui.showLog ? `<div class="log">${esc(car.log.slice(-120).join('\n')) || 'Empty'}</div>` : ''}
    <div class="small muted" style="text-align:center">Car health app v${VERSION}</div>`;
}

// ---------------- start ----------------
async function start() {
  let s = store.settings();
  // The adapter has arrived: switch everyone to the real car once. Practice mode stays in Settings.
  if (!s.realV) {
    store.saveSettings({ practice: false, realV: 1 });
    s = store.settings();
  }
  store.useDatabase(s.practice);
  if (s.practice) {
    // New practice data came with new features: start the pretend history over once.
    if (s.seedV !== 6) {
      await store.clearAll();
      store.saveSettings({ seedV: 6 });
    }
    await seedPracticeHistory();
    seedPracticeMaint();
  }
  await render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
  // Real car: reconnect quietly to the adapter used last time, if the browser allows it.
  if (!s.practice && s.adapterId && navigator.bluetooth && navigator.bluetooth.getDevices) car.connect({ silent: true }).catch(() => {});
}
start();
window.__car = car; // handy for debugging from the browser console
