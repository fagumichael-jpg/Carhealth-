import { car } from './car.js';
import * as store from './data/store.js';
import { seedPracticeHistory } from './data/practice-seed.js';
import { describe, TAGS } from './data/codes.js';
import { engineCard, batteryStatus, coolingStatus, fuelStatus, overall, uniqueCodes, learningState, METRICS } from './data/health.js';
import { askForHelp } from './ai.js';
import { SCENARIOS } from './obd/transport-sim.js';
import { bleSupported } from './obd/transport-ble.js';
import { esc, ICON, SYMBOL, COLOR, FG, back, temp, tempUnit, toTemp, speed, dist, speedUnit, toSpeed, dayName, when, lineChart, barChart, carMap } from './ui/util.js';

export const VERSION = '0.1.0';
const app = document.getElementById('app');
const ui = {}; // per-screen state (open sections etc.)

// ---------------- data ----------------
async function load() {
  const [scans, drives, recordings] = await Promise.all([store.all('scans'), store.all('drives'), store.all('recordings')]);
  return { scans, drives, recordings, scan: scans[scans.length - 1] || null };
}

// ---------------- shell ----------------
const ROUTES = { '': home, engine, battery, cooling, fuel, modules, help, live, settings: settingsScreen, history };

async function render() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  const screen = ROUTES[name] || home;
  car.extraKeys = name === 'live' ? ['load', 'maf', 'timing', 'o2B1S1', 'o2B2S1', 'ecuVolts', 'fuel', 'iat'] : [];
  const html = await screen(await load());
  app.innerHTML = (store.settings().practice ? '<div class="practice-banner">Practice mode · pretend car, not real data</div>' : '') + html;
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
    const q = (document.getElementById('q') || {}).value || '';
    ui.helpQ = q;
    await runHelp(q);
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
};

async function applySetting(key, val) {
  if (key === 'practice') {
    await car.disconnect();
    store.saveSettings({ practice: val });
    store.useDatabase(val);
    if (val) await seedPracticeHistory();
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

function card(c, href, span) {
  return `<div class="card t-${c.tone}${span ? ' span2' : ''}">
    <div class="card-top"><span class="badge" aria-hidden="true">${SYMBOL[c.tone]}</span><div class="card-title">${esc(c.title)}</div><div class="card-word">${esc(c.word)}</div></div>
    <div class="card-body"><div class="card-reason">${esc(c.reason)}</div><a class="btn" href="${href}">See details</a></div></div>`;
}

async function home({ scan, drives }) {
  const cards = [engineCard(scan), batteryStatus(drives), coolingStatus(drives), fuelStatus(drives, scan)];
  const o = overall(cards);
  const learn = learningState(drives);
  return `
  <div class="stack6">
    <div style="font-size:18px;color:var(--muted);font-weight:700">2017 Nissan Maxima</div>
    <h1>${esc(o.headline)}</h1>
    <div class="muted" style="font-size:19px">${esc(o.sub)}</div>
  </div>
  <button class="big-btn" data-act="check" ${car.busy ? 'disabled' : ''}>${ICON.search} Check my car</button>
  ${statusLine(scan)}
  ${car.state === 'connected' && car.drive && car.drive.crankV == null && !car.live.rpm ? '<div class="status-line muted">Start the engine now to test the battery.</div>' : ''}
  ${!learn.done && drives.length ? `<div class="status-line muted small">Learning what's normal for this car: day ${learn.day} of ${learn.of}</div>` : ''}
  <div class="grid2">
    ${card(cards[0], '#/engine')}${card(cards[1], '#/battery')}${card(cards[2], '#/cooling')}${card(cards[3], '#/fuel')}
    ${card({ tone: 'gray', title: 'Brakes and airbags', word: 'Not checked yet', reason: 'ABS, SRS and CVT need Nissan-specific requests. Coming later.' }, '#/modules', true)}
  </div>
  <a class="btn outline3" href="#/help">${ICON.help} What's wrong? Ask for help</a>
  <a class="link-btn" href="#/live">Live data and settings (advanced)</a>`;
}

async function engine({ scan, scans }) {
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
      const kind = c.kinds.includes('stored') ? null : c.kinds.includes('pending') ? 'Pending: seen once, not confirmed yet. The light may not be on.' : 'Permanent: stays until the car\'s own test passes. Clearing won\'t remove it.';
      const fixOpen = ui['fix' + idx];
      const fixes = d.fixes || [];
      return `
      <div class="card t-${t}">
        <div class="code-head bg-${t}">
          <div class="code-num fg-${t}">${esc(c.code)}</div>
          <div class="code-title">${esc(d.title)}</div>
          <div class="small muted">${esc(d.sub)}${c.module && c.module !== 'Engine' ? ' · ' + esc(c.module) : ''}</div>
        </div>
        <div style="padding:16px 18px;display:flex;flex-direction:column;gap:14px">
          <div class="body">${esc(d.detail)}</div>
          <div class="body" style="font-weight:700">${esc(d.safe)}</div>
          ${kind ? `<div class="muted">${esc(kind)}</div>` : ''}
          <div class="table blue">
            <div class="tr"><span>Light first came on</span><b>${first ? esc(dayName(first)) : 'Today'}</b></div>
            ${scan.distMil != null && scan.mil ? `<div class="tr"><span>Driven with light on</span><b>${esc(dist(scan.distMil))}</b></div>` : ''}
            <div class="tr"><span>Getting worse?</span><b class="${newer ? 'fg-yellow' : 'fg-green'}">${newer ? 'New codes since' : 'No, steady'}</b></div>
          </div>
        </div>
      </div>
      ${d.effects && d.effects.length ? `<div class="stack"><h2>What it affects</h2>${d.effects
        .map((e) => `<div class="item"><span class="badge sm ${e.ok ? 'b-green' : 'b-yellow'}" aria-hidden="true">${e.ok ? '✓' : '!'}</span><div class="stack6" style="gap:2px"><div class="item-name">${esc(e.name)}</div><div class="item-note">${esc(e.note)}</div></div></div>`)
        .join('')}</div>` : ''}
      ${fixes.length ? `<button class="btn" style="min-height:64px;font-size:22px" data-act="toggle" data-arg="fix${idx}" aria-expanded="${!!fixOpen}">${fixOpen ? 'Hide possible fixes' : 'Possible fixes' + (n > 1 ? ' for ' + esc(c.code) : '')}</button>` : ''}
      ${fixOpen ? `<div class="stack"><div class="muted">Most likely first. Try them in this order.</div>${fixes
        .map((f, i) => {
          const key = idx + '-' + i;
          const tag = TAGS[f.tag];
          const canMap = !!(f.spot || f.hose);
          return `<div class="item" style="padding:14px 16px"><span class="num">${i + 1}</span><div class="stack6" style="flex:1;min-width:0">
            <div class="item-name">${esc(f.name)}</div><div class="item-note">${esc(f.note)}</div>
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
    <div class="row"><div style="flex:none;width:76px;height:76px;border-radius:18px;border:3px solid ${COLOR[tone]};display:flex;align-items:center;justify-content:center" class="bg-${tone}">${ICON.engine(COLOR[tone])}</div>
      <div class="stack6"><h1 style="font-size:32px">${scan.mil ? 'Engine light is on' : codes.every((c) => !c.kinds.includes('stored')) ? 'Engine light is off' : n === 1 ? 'A code was found' : 'Codes were found'}</h1><div class="muted">${n} code${n > 1 ? 's' : ''} found · saved to history</div></div></div>
    ${cleared}
    ${blocks}
    ${ff ? `<button class="btn outline left" data-act="toggle" data-arg="freeze">${ui.freeze ? 'Hide what the engine was doing' : 'What was the engine doing when this happened?'}</button>
      ${ui.freeze ? `<div class="table blue" style="padding:4px 2px"><div class="tr muted" style="border:0">When ${esc(ff.code)} set:</div>
        ${[['Car speed', ff.speed != null ? speed(ff.speed) + (ff.speed < 1 ? ' (stopped)' : '') : null], ['Engine temperature', ff.coolant != null ? temp(ff.coolant) + (ff.coolant < 50 ? ' (cold)' : '') : null], ['Outside air', ff.ambient != null ? temp(ff.ambient) : null], ['Fuel level', ff.fuel != null ? Math.round(ff.fuel) + '%' : null], ['Engine speed', ff.rpm != null ? Math.round(ff.rpm).toLocaleString() + ' RPM' : null], ['Engine load', ff.load != null ? Math.round(ff.load) + '%' : null], ['Fuel trim bank 1 (short / long)', ff.stftB1 != null ? `${ff.stftB1.toFixed(0)}% / ${ff.ltftB1.toFixed(0)}%` : null]]
          .filter((r) => r[1] != null)
          .map((r) => `<div class="tr"><span>${r[0]}</span><b>${esc(r[1])}</b></div>`)
          .join('')}</div>` : ''}` : ''}
    <a class="big-btn" style="min-height:84px;font-size:26px" href="#/help">What's wrong? Ask for help</a>
    ${ui.askClear ? `<div class="notice bg-red" style="border-color:var(--red);font-weight:400"><div style="font-size:23px;font-weight:700" class="fg-red">Before you clear the codes</div>
        <div style="margin:8px 0 12px">The light will come back if the problem is still there. The car also forgets its self-test results for a while.</div>
        <div class="row"><button class="btn danger" data-act="doClear">Yes, clear it</button><button class="btn quiet" style="border-color:#fff;color:#fff" data-act="cancelClear">Cancel</button></div></div>`
      : `<button class="btn quiet" style="min-height:60px" data-act="startClear">Clear the codes and turn off the light</button>`}`;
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
  const others = [];
  const fs = fuelStatus(drives, scan);
  const cs = coolingStatus(drives);
  others.push({ tone: fs.parts.mis.tone === 'gray' ? 'gray' : fs.tone === 'green' ? 'green' : fs.tone, name: 'Misfires', note: fs.tone === 'green' ? 'None on any of the 6 cylinders' : fs.reason });
  others.push({ tone: cs.tone, name: 'Engine cooling', note: cs.parts.warm.now ? `Warms up in ${Math.round(cs.parts.warm.now)} minutes${cs.tone === 'green' ? ', same as usual' : ''}` : cs.reason });
  const cat = scan && scan.catalyst && scan.catalyst.length ? scan.catalyst : null;
  others.push({ tone: cat ? (cat.every((c) => c.pass) ? 'green' : 'yellow') : 'gray', name: 'Catalytic converter', note: cat ? (cat.every((c) => c.pass) ? 'Passing its self-test with room to spare' : 'Close to failing its self-test') : 'Checked during "Check my car"' });
  return `${back()}
    <div class="stack6"><div class="eyebrow">Early warning</div><h1>Battery and charging</h1></div>
    <div class="tabs">${Object.entries(T).map(([k, t]) => `<button class="tab" data-act="tab" data-arg="${k}" aria-pressed="${k === tab}">${esc(t.label)}</button>`).join('')}</div>
    <div class="card t-${tone}" style="padding:16px 18px;gap:8px"><div class="card-word fg-${tone}" style="font-size:20px">${esc(msgs[0])}</div><div class="headline">${esc(msgs[1])}</div><div class="body" style="font-size:19px">${esc(msgs[2])}</div>
      ${p.now != null ? `<div class="muted">Lately: ${p.now.toFixed(1)} V${p.band ? ` · normal for this car: ${p.band.lo.toFixed(1)} to ${p.band.hi.toFixed(1)} V` : ''}</div>` : ''}</div>
    ${p.series.length ? lineChart({ points: p.series, band: p.band, min: m.min, max: m.max, fmt: (v) => v.toFixed(1) + 'V', unitLabel: m.unit, label: `${m.unit} over time. Lately ${p.now?.toFixed(1)} volts.` }) : ''}
    <div class="small muted" style="font-size:17px;line-height:1.4">${learningNote(drives) || 'The green band is what\'s normal for <b>this</b> Maxima, learned from its first 2 weeks of driving. Nissan changes charging on purpose to save fuel, so we compare the car to itself.'}</div>
    <div class="stack"><h2>Other things we watch</h2>
      ${others.map((o) => `<div class="item" style="align-items:center"><span class="badge sm b-${o.tone}" aria-hidden="true">${SYMBOL[o.tone]}</span><div><div class="item-name">${esc(o.name)}</div><div class="item-note">${esc(o.note)}</div></div></div>`).join('')}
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

async function modules() {
  return `${back()}
    <div class="stack6"><div class="eyebrow">Brakes, airbags, transmission</div><h1>Brakes and airbags</h1></div>
    ${verdictCard('gray', 'Not checked yet', "We can't read these yet", 'ABS, SRS and CVT modules need Nissan-specific requests. We still have to test them on the car.')}
    <div class="stack"><h2>What we can tell you now</h2>
      <div class="table"><div class="tr"><span>ABS brake light</span><b>Check dashboard</b></div><div class="tr"><span>Airbag light</span><b>Check dashboard</b></div><div class="tr"><span>Transmission</span><b>Check dashboard</b></div></div>
      <div class="muted" style="font-size:17px">For now, look at the dashboard after starting the car. The ABS and airbag lights should go off within a few seconds. CVT codes that affect emissions do show up under Engine light.</div>
    </div>
    <div class="stack"><h2>Watch for</h2>
      <div class="bullet">The ABS, brake or airbag light stays on</div>
      <div class="bullet">The brake pedal feels soft or goes too far down</div>
      <div class="bullet">The car jerks, slips or hesitates when speeding up</div>
    </div>
    <a class="btn outline3" href="#/help">What's wrong? Ask for help</a>`;
}

async function help({ scan, drives }) {
  if (!ui.helpAnswer && !ui.helpLoading && !ui.helpError) setTimeout(() => runHelp(''), 0);
  const a = ui.helpAnswer;
  const n = scan ? uniqueCodes(scan).length : 0;
  const weeks = drives.length ? Math.max(1, Math.round((Date.now() - drives[0].at) / (7 * 86400000))) : 0;
  return `${back()}
    <div class="stack6"><h1>Here's what's probably going on</h1>
      <div class="muted" style="font-size:17px">Looked at: ${n ? (n === 1 ? 'the code' : n + ' codes') + ', the engine snapshot, ' : ''}${weeks ? weeks + ' weeks of history' : 'no history yet'}.</div></div>
    ${ui.helpLoading && !a ? '<div class="spinner" style="margin:30px auto"></div><div class="muted" style="text-align:center">Thinking it over…</div>' : ''}
    ${ui.helpError ? `<div class="notice bg-red fg-red" style="border-color:var(--red)">${esc(ui.helpError)}</div>` : ''}
    ${a ? `
    <div class="card" style="border-color:var(--link);padding:18px;font-size:21px;line-height:1.45">${esc(a.summary)}</div>
    ${a.causes && a.causes.length ? `<div class="stack"><h2>Possible causes</h2>${a.causes
      .map((c, i) => `<div class="item" style="flex-direction:column;gap:8px"><div class="row" style="justify-content:space-between;width:100%;align-items:baseline"><span class="item-name">${esc(c.name)}</span><span style="font-size:17px;font-weight:700;white-space:nowrap;color:${i ? '#A1A1AA' : '#FFCC00'}">${esc(c.odds)}</span></div>
        <div class="bar" style="height:12px;border-radius:6px;width:100%"><div style="height:12px;width:${Math.max(5, Math.min(100, c.pct || 30))}%;background:${i ? '#A1A1AA' : '#FFCC00'}"></div></div><div class="item-note">${esc(c.why)}</div></div>`)
      .join('')}</div>` : ''}
    ${a.steps && a.steps.length ? `<div class="stack"><h2>What to do next</h2>${a.steps.map((s, i) => `<div class="row" style="align-items:flex-start;font-size:20px;line-height:1.4"><span class="num">${i + 1}</span><span>${esc(s)}</span></div>`).join('')}</div>` : ''}
    ` : ''}
    <div class="card" style="padding:16px 18px;gap:10px;border-width:2px">
      <label for="q" style="font-size:21px;font-weight:700">Ask a question</label>
      <input id="q" class="input" value="${esc(ui.helpQ || '')}" placeholder="Example: Can I drive 300 km to see family?" enterkeyhint="send">
      <button class="btn outline" data-act="ask">Ask</button>
      ${a && a.answer ? `<div class="answer">${esc(a.answer)}</div>` : ''}
    </div>
    <div class="small muted">${a && a.source === 'claude' ? 'This is a best guess from your car\'s data. It does not replace a mechanic. Each check costs a few cents.' : a && a.source === 'practice' ? 'Practice answer from the app\'s built-in code list. Once the help service is set up, real checks go to Claude (a few cents each).' : 'Answer from the app\'s built-in code list. The help service is not set up yet.'}</div>`;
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
    <h2>Help service</h2>
    <div class="table" style="padding:12px;gap:10px">
      <div class="small muted">Where "What's wrong?" sends its questions. Fill in after the Cloudflare Worker is set up.</div>
      <input class="input" data-set="workerUrl" value="${esc(s.workerUrl)}" placeholder="https://car-help.example.workers.dev" inputmode="url">
      <input class="input" data-set="appToken" value="${esc(s.appToken)}" placeholder="App password" type="password">
    </div>
    ${s.practice ? `<button class="btn ${ui.confirmReset ? 'danger' : 'quiet'}" data-act="resetPractice">${ui.confirmReset ? 'Tap again to erase practice history' : 'Reset practice history'}</button>` : ''}
    <button class="btn outline" data-act="toggle" data-arg="showLog">${ui.showLog ? 'Hide adapter log' : 'Show adapter log'}</button>
    ${ui.showLog ? `<div class="log">${esc(car.log.slice(-120).join('\n')) || 'Empty'}</div>` : ''}
    <div class="small muted" style="text-align:center">Car health app v${VERSION}</div>`;
}

// ---------------- start ----------------
async function start() {
  const s = store.settings();
  store.useDatabase(s.practice);
  if (s.practice) await seedPracticeHistory();
  await render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
  // Real car: reconnect quietly to the adapter used last time, if the browser allows it.
  if (!s.practice && s.adapterId && navigator.bluetooth && navigator.bluetooth.getDevices) car.connect({ silent: true }).catch(() => {});
}
start();
window.__car = car; // handy for debugging from the browser console
