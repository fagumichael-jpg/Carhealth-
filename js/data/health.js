// Turns saved drives and scans into the green / yellow / red cards.
// "Normal" is learned from this car's own first weeks of driving, not from a generic table,
// because Nissan varies charging voltage on purpose and every car is a little different.

import { describe } from './codes.js';

export const LEARN_DAYS = 14;
export const LEARN_MIN_DRIVES = 10;

// Tires: the 2017 Maxima's door sticker says 33 psi (228 kPa) front and rear.
// The dashboard light comes on about 25% below that; we go red there too.
export const TIRE_SPEC_KPA = 228;
const TIRE_RED_KPA = 171;
// Nissan's CVT fluid wear counter: fluid change suggested around 210,000 (to confirm in the service manual).
export const CVT_DEG_LIMIT = 210000;

// floor = the narrowest the normal band may be, so tiny day-to-day noise isn't flagged.
// red = hard limits that are bad on any car.
export const METRICS = {
  crankV: { label: 'Volts while starting', floor: 0.25, red: (v) => v < 9.6, unit: 'V', dp: 1 },
  restV: { label: 'Battery with engine off', floor: 0.15, red: (v) => v < 12.2, unit: 'V', dp: 2 },
  crankSec: { label: 'Time to start (cranking)', floor: 0.3, red: (v) => v > 3, unit: 's', dp: 1, lowerIsBetter: true },
  parkDrop: { label: 'Battery drop while parked', floor: 0.12, red: (v) => v > 0.8, unit: 'V', dp: 2, lowerIsBetter: true },
  idleV: { label: 'Volts at idle', floor: 0.3, red: (v) => v < 12.8 || v > 15.2, unit: 'V', dp: 1 },
  driveV: { label: 'Volts while driving', floor: 0.5, red: (v) => v < 12.4 || v > 15.2, unit: 'V', dp: 1 },
  warmupMin: { label: 'Minutes to warm up', floor: 1.5, red: (v) => v > 25, unit: 'min', dp: 1 },
  runTemp: { label: 'Running temperature', floor: 3, red: (v) => v > 106, unit: '°C', dp: 0 },
  maxTemp: { label: 'Hottest on the drive', floor: 4, red: (v) => v > 110, unit: '°C', dp: 0 },
  ltftB1: { label: 'Long-term fuel trim, bank 1', floor: 4, red: (v) => Math.abs(v) > 20, unit: '%', dp: 1 },
  ltftB2: { label: 'Long-term fuel trim, bank 2', floor: 4, red: (v) => Math.abs(v) > 20, unit: '%', dp: 1 },
  economy: { label: 'Fuel used (L/100 km)', floor: 1.2, red: () => false, unit: 'L/100 km', dp: 1 },
  idleRpm: { label: 'Warm idle speed', floor: 60, red: (v) => v > 1000 || v < 500, unit: 'RPM', dp: 0 },
  idleThrottle: { label: 'Throttle opening at idle', floor: 1.5, red: () => false, unit: '%', dp: 1 },
  idleMaf: { label: 'Air flow at idle', floor: 0.6, red: () => false, unit: 'g/s', dp: 1 },
  o2B1: { label: 'Front air-fuel sensor, bank 1', floor: 0.12, red: (v) => v <= 0, unit: '', dp: 2 },
  o2B2: { label: 'Front air-fuel sensor, bank 2', floor: 0.12, red: (v) => v <= 0, unit: '', dp: 2 },
  evapRoom: { label: 'EVAP leak test score', floor: 0.12, red: (v) => v <= 0, unit: '', dp: 2 },
  idleTiming: { label: 'Engine timing at idle', floor: 3, red: () => false, unit: '°', dp: 0 },
  catB1: { label: 'Catalytic converter, bank 1', floor: 0.12, red: (v) => v <= 0, unit: '', dp: 2 },
  catB2: { label: 'Catalytic converter, bank 2', floor: 0.12, red: (v) => v <= 0, unit: '', dp: 2 },
  misfireTotal: { label: 'Misfires on the drive', floor: 3, red: (v) => v > 30, unit: '', dp: 0, lowerIsBetter: true },
  cvtTemp: { label: 'Transmission fluid, normal driving', floor: 4, red: (v) => v > 105, unit: '°C', dp: 0 },
  cvtMax: { label: 'Transmission fluid, hottest on the drive', floor: 5, red: (v) => v > 115, unit: '°C', dp: 0 },
  cvtSlip: { label: 'Transmission slip at cruise', floor: 1.5, red: (v) => v > 8, unit: '%', dp: 1, lowerIsBetter: true },
  tireFL: { label: 'Front left tire', floor: 10, red: (v) => v < TIRE_RED_KPA, unit: 'kPa', dp: 0 },
  tireFR: { label: 'Front right tire', floor: 10, red: (v) => v < TIRE_RED_KPA, unit: 'kPa', dp: 0 },
  tireRL: { label: 'Rear left tire', floor: 10, red: (v) => v < TIRE_RED_KPA, unit: 'kPa', dp: 0 },
  tireRR: { label: 'Rear right tire', floor: 10, red: (v) => v < TIRE_RED_KPA, unit: 'kPa', dp: 0 },
};

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
};

export function learningState(drives) {
  if (!drives.length) return { done: false, day: 0, of: LEARN_DAYS, drives: 0 };
  const first = drives[0].at;
  const day = Math.floor((Date.now() - first) / 86400000) + 1;
  const done = day > LEARN_DAYS && drives.length >= LEARN_MIN_DRIVES;
  return { done, day: Math.min(day, LEARN_DAYS), of: LEARN_DAYS, drives: drives.length, until: first + LEARN_DAYS * 86400000 };
}

export function baseline(drives, key) {
  if (!drives.length) return null;
  const until = drives[0].at + LEARN_DAYS * 86400000;
  const vals = drives.filter((d) => d.at < until && d[key] != null).map((d) => d[key]);
  if (vals.length < 5) return null;
  const m = mean(vals);
  const half = Math.max(2 * sd(vals), METRICS[key].floor);
  const lo = METRICS[key].lowerIsBetter ? 0 : m - half;
  return { mean: m, lo, hi: m + half, n: vals.length };
}

// Status of one metric: recent typical value vs. the learned band.
export function evaluate(drives, key) {
  const series = drives.filter((d) => d[key] != null).map((d) => ({ at: d.at, v: d[key] }));
  const recent = series.slice(-5).map((p) => p.v);
  const now = recent.length ? median(recent) : null;
  const latest = series.length ? series[series.length - 1].v : null;
  const band = baseline(drives, key);
  let tone = 'green';
  let dir = 0;
  if (now == null) tone = 'gray';
  else if (METRICS[key].red(now)) tone = 'red';
  else if (band) {
    if (now < band.lo) (tone = 'yellow'), (dir = -1);
    else if (now > band.hi) (tone = 'yellow'), (dir = 1);
  }
  // Drifting: last 3 weeks moving steadily toward the edge of the band.
  let drift = 0;
  if (band && series.length >= 8) {
    const cut = Date.now() - 21 * 86400000;
    const pts = series.filter((p) => p.at >= cut);
    if (pts.length >= 6) {
      const xs = pts.map((p) => (p.at - cut) / 86400000);
      const ys = pts.map((p) => p.v);
      const mx = mean(xs);
      const my = mean(ys);
      const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1;
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / den;
      drift = slope * 21; // change over 3 weeks
      const width = band.hi - band.lo;
      if (tone === 'green' && Math.abs(drift) > width * 0.6) (tone = 'yellow'), (dir = Math.sign(drift));
    }
  }
  return { key, tone, now, latest, band, dir, drift, series };
}

const WORST = { red: 3, yellow: 2, green: 1, gray: 0 };
export const worst = (...tones) => tones.reduce((a, b) => (WORST[b] > WORST[a] ? b : a), 'gray');

// ---- systems shown on the home screen ----

export function engineCard(scan) {
  if (!scan) return { id: 'engine', tone: 'gray', title: 'Engine light', word: 'Not checked yet', reason: 'Tap "Check my car" to read the codes.' };
  const codes = uniqueCodes(scan);
  if (!codes.length) return { id: 'engine', tone: 'green', title: 'Engine light', word: 'No codes', reason: 'No trouble codes stored.' };
  const ds = codes.map((c) => describe(c.code));
  if (!scan.mil && codes.every((c) => c.kinds.length === 1 && c.kinds[0] === 'permanent')) {
    return { id: 'engine', tone: 'yellow', title: 'Engine light', word: 'Re-testing', reason: 'Light is off. The car is re-checking: ' + ds[0].title.toLowerCase() + '.' };
  }
  const tone = worst(...ds.map((d) => d.level), scan.mil ? 'yellow' : 'green');
  const main = ds.find((d) => d.level === tone) || ds[0];
  return {
    id: 'engine', tone,
    title: 'Engine light',
    word: tone === 'red' ? 'Fix now' : 'Look at soon',
    reason: main.title + '. ' + (codes.length > 1 ? `${codes.length} codes.` : main.safe.split('.')[0] + '.'),
  };
}

export function uniqueCodes(scan) {
  const seen = new Map();
  for (const [kind, list] of [['stored', scan.stored], ['pending', scan.pending], ['permanent', scan.permanent]]) {
    for (const c of list || []) {
      if (!seen.has(c.code)) seen.set(c.code, { ...c, kinds: [kind] });
      else seen.get(c.code).kinds.push(kind);
    }
  }
  return [...seen.values()];
}

export function batteryStatus(drives) {
  const crank = evaluate(drives, 'crankV');
  const idle = evaluate(drives, 'idleV');
  const drive = evaluate(drives, 'driveV');
  const tone = worst(crank.tone, idle.tone, drive.tone);
  let word = 'Good';
  let reason = 'Battery, starter and charging look normal.';
  if (crank.tone === 'gray' && idle.tone === 'gray') (word = 'Not checked yet'), (reason = 'Needs a drive with the app connected.');
  else if (crank.tone === 'red') (word = 'Weak'), (reason = 'Starting voltage is very low. Battery may fail soon.');
  else if (crank.tone === 'yellow' && crank.dir < 0) (word = 'Getting weaker'), (reason = 'Starting power is dropping. Get it tested.');
  else if (idle.tone !== 'green' && idle.tone !== 'gray') (word = 'Check charging'), (reason = 'Charging voltage at idle is out of its usual range.');
  else if (drive.tone !== 'green' && drive.tone !== 'gray') (word = 'Check charging'), (reason = 'Charging voltage while driving is out of its usual range.');
  return { id: 'battery', tone, word, reason, title: 'Electrical monitoring', parts: { crank, idle, drive } };
}

export function coolingStatus(drives) {
  const warm = evaluate(drives, 'warmupMin');
  const run = evaluate(drives, 'runTemp');
  const max = evaluate(drives, 'maxTemp');
  const tone = worst(warm.tone, run.tone, max.tone);
  let word = 'Good';
  let reason = 'Warms up and stays at the right temperature.';
  if (run.tone === 'gray') (word = 'Not checked yet'), (reason = 'Needs a drive with the app connected.');
  else if (run.tone === 'red' || max.tone === 'red') (word = 'Too hot'), (reason = 'Engine is running hot. Pull over and check coolant.');
  else if (run.tone === 'yellow' || max.tone === 'yellow') {
    const cool = (run.tone === 'yellow' ? run.dir : max.dir) < 0;
    word = cool ? 'Running cool' : 'Running warmer';
    reason = cool ? 'Running cooler than usual. Thermostat may be sticking open.' : 'Running warmer than usual. Check coolant and fans.';
  }
  else if (warm.tone === 'yellow') (word = 'Slow to warm'), (reason = warm.dir > 0 ? 'Takes longer to warm up than usual. Thermostat?' : 'Warms up faster than usual.');
  return { id: 'cooling', tone, word, reason, title: 'Cooling', parts: { warm, run, max } };
}

export function fuelStatus(drives, scan) {
  const mis = evaluate(drives, 'misfireTotal');
  const t1 = evaluate(drives, 'ltftB1');
  const t2 = evaluate(drives, 'ltftB2');
  const last = drives.filter((d) => d.misfires).slice(-1)[0];
  const perCyl = (scan && scan.misfires) || (last && last.misfires) || null;
  const worstCyl = perCyl ? perCyl.reduce((a, b) => ((b.last || 0) > (a.last || 0) ? b : a), { last: 0 }) : null;
  let tone = worst(mis.tone, t1.tone, t2.tone);
  let word = 'Good';
  let reason = 'No misfires on any cylinder.';
  if (worstCyl && worstCyl.last >= 10) {
    tone = worst(tone, worstCyl.last > 30 ? 'red' : 'yellow');
    word = 'Misfire';
    reason = `Cylinder ${worstCyl.cyl} is misfiring.`;
  } else if (t1.tone !== 'green' && t1.tone !== 'gray' || t2.tone !== 'green' && t2.tone !== 'gray') {
    const lean = (t1.now || 0) > 0 || (t2.now || 0) > 0;
    word = lean ? 'Running lean' : 'Running rich';
    reason = lean ? 'ECM is adding extra fuel. Vacuum leak or MAF?' : 'ECM is cutting fuel more than usual.';
  } else if (mis.tone === 'gray' && t1.tone === 'gray') (word = 'Not checked yet'), (reason = 'Needs a drive with the app connected.');
  return { id: 'fuel', tone, word, reason, title: 'Fuel and spark', parts: { mis, t1, t2, perCyl } };
}

export function overall(cards) {
  const t = worst(...cards.map((c) => c.tone));
  if (t === 'red') return { tone: t, headline: 'Your car needs attention', sub: 'Something needs fixing soon. See the red card.' };
  if (t === 'yellow') {
    const n = cards.filter((c) => c.tone === 'yellow').length;
    return { tone: t, headline: 'Your car is mostly OK', sub: n === 1 ? 'One thing to look at. Nothing urgent.' : `${n} things to look at. Nothing urgent.` };
  }
  if (t === 'green') return { tone: t, headline: 'Your car looks good', sub: 'Nothing to worry about.' };
  return { tone: t, headline: "Let's check your car", sub: 'Plug in the adapter, turn the key, and tap the button.' };
}

// ---- fuel economy ----
export function economyStatus(drives) {
  // Very short trips burn a lot while warming up, so only count drives of 5 km or more.
  const usable = drives.filter((d) => d.economy != null && (d.distanceKm || 0) >= 5);
  const e = evaluate(usable, 'economy');
  let tone = e.tone;
  let word = 'Normal';
  let reason = 'Using about the usual amount of gas.';
  if (e.tone === 'gray') (word = 'Not checked yet'), (reason = 'Needs a drive of 5 km or more with the app connected.');
  else if (e.dir > 0) (tone = 'yellow'), (word = 'Using more gas'), (reason = 'Burning more fuel than this car usually does.');
  else if (e.dir < 0) (tone = 'green'), (word = 'Better than usual'), (reason = 'Using less gas than usual. Nice.');
  return { id: 'economy', tone, word, reason, title: 'Fuel economy', part: e, drives: usable };
}

// ---- battery strength (plain verdict) ----
export function batteryStrength(drives) {
  const crank = evaluate(drives, 'crankV');
  const rest = evaluate(drives, 'restV');
  if (crank.now == null) return null;
  let word = 'Strong';
  let tone = 'green';
  if (crank.now < 9.6 || (rest.now != null && rest.now < 12.2)) (word = 'Weak'), (tone = 'red');
  else if (crank.now < 10.2 || crank.tone === 'yellow' || (rest.now != null && rest.now < 12.4)) (word = 'Getting weak'), (tone = 'yellow');
  const m = new Date().getMonth();
  const season = m >= 9 || m <= 2;
  const winter = tone === 'green' ? 'Should start fine in the cold.' : tone === 'yellow' ? 'May struggle on a very cold morning. Get it tested before deep winter.' : 'Likely to fail on a cold morning. Replace it soon.';
  return { word, tone, crank: crank.now, rest: rest.now, winter: season ? winter : null };
}

// ---- electrical parts known to fail on this car that OBD can watch ----
export function electricalParts(drives, scan) {
  const out = [];
  const part = (name, what, keys, okNote, badNote) => {
    const ev = keys.map((k) => evaluate(drives, k));
    const tone = worst(...ev.map((x) => x.tone));
    out.push({ name, what, tone, note: tone === 'gray' ? 'Needs a drive with the app connected.' : tone === 'green' ? okNote(ev) : badNote(ev) });
  };
  part('Battery', 'Starting voltage and voltage with the car off', ['crankV'],
    (e) => `Dips to ${e[0].now.toFixed(1)} V when starting. Normal for this car.`,
    (e) => `Dips to ${e[0].now.toFixed(1)} V when starting, lower than it used to.`);
  part('Starter motor', 'How long the engine cranks before it starts', ['crankSec'],
    (e) => `Starts in about ${e[0].now.toFixed(1)} seconds. Normal for this car.`,
    (e) => `Taking longer to start than it used to (${e[0].now.toFixed(1)} s). If the battery tests fine, the starter may be wearing out.`);
  part('Battery drain while parked', 'Battery voltage when parked vs. at the next start', ['parkDrop'],
    (e) => `Drops about ${e[0].now.toFixed(2)} V overnight. Normal.`,
    (e) => `Losing more charge while parked than usual (${e[0].now.toFixed(2)} V). Something may be staying on: a trunk or glove box light, or a module that won't sleep.`);
  part('Alternator', 'Charging voltage at idle and while driving', ['idleV', 'driveV'],
    (e) => `Charging at ${e[0].now?.toFixed(1)} V idle. Normal.`,
    (e) => `Charging is outside its usual range (${e[0].now?.toFixed(1)} V idle). Have the alternator and belt checked.`);
  part('Front air-fuel sensors', "The car's own sensor self-test", ['o2B1', 'o2B2'],
    () => 'Passing their self-test with room to spare.',
    () => 'Closer to failing their self-test than usual. A common part on this engine.');
  part('Mass air flow (MAF) sensor', 'Air flow at warm idle, with fuel trims', ['idleMaf', 'ltftB1', 'ltftB2'],
    () => 'Reading the same as always.',
    () => 'Reading differently than usual. Try cleaning it with MAF cleaner.');
  part('Throttle body', 'Idle speed, how far it opens, and timing at idle', ['idleRpm', 'idleThrottle', 'idleTiming'],
    (e) => `Idles at about ${Math.round(e[0].now)} RPM, steady.`,
    () => 'Idle is drifting. Carbon buildup is common on this engine. A cleaning usually fixes it.');
  part('Coolant temperature sensor and thermostat', 'Warm-up time and running temperature', ['warmupMin', 'runTemp'],
    () => 'Warming up and holding temperature normally.',
    () => 'Warm-up or running temperature has changed. Thermostat or sensor may be failing.');
  return out;
}

// ---- transmission (CVT) ----
export function transmissionStatus(drives, scan, setUp = true) {
  const run = evaluate(drives, 'cvtTemp');
  const max = evaluate(drives, 'cvtMax');
  const slip = evaluate(drives, 'cvtSlip');
  const lastDeg = [...drives].reverse().find((d) => d.cvtDeg != null);
  const deg = lastDeg ? lastDeg.cvtDeg : null;
  const wear = deg == null ? null : deg / CVT_DEG_LIMIT;
  const codes = scan ? uniqueCodes(scan).filter((c) => /^P0(7|8|9)|^P17|^U0101/.test(c.code) || c.module === 'Transmission') : [];
  const wearTone = wear == null ? 'gray' : wear >= 1 ? 'red' : wear >= 0.7 ? 'yellow' : 'green';
  let tone = worst(run.tone, max.tone, slip.tone, wearTone, codes.length ? 'yellow' : 'gray');
  let word = 'Good';
  let reason = 'Fluid temperature and wear look normal.';
  if (codes.length) (word = 'Has a code'), (reason = 'The transmission has a trouble code: ' + describe(codes[0].code).title.toLowerCase() + '.');
  else if (run.tone === 'gray' && wear == null) {
    tone = 'gray';
    word = 'Not set up yet';
    reason = setUp ? 'Needs a drive with the app connected.' : 'Run the transmission test once to turn this on.';
  } else if (run.tone === 'red' || max.tone === 'red') (word = 'Too hot'), (reason = 'Transmission fluid got very hot. Heat wears a CVT out fast.');
  else if (wearTone === 'red') (word = 'Change fluid'), (reason = 'The fluid wear counter is past Nissan\'s limit. Time for a CVT fluid change.');
  else if (slip.tone === 'red' || slip.tone === 'yellow') (word = 'Slipping more'), (reason = 'The transmission is slipping more than it used to at highway speed.');
  else if (run.tone === 'yellow' || max.tone === 'yellow') {
    const hot = (run.tone === 'yellow' ? run.dir : max.dir) > 0;
    word = hot ? 'Running warmer' : 'Running cooler';
    reason = hot ? 'Transmission fluid runs hotter than usual. Check the fluid and the cooler.' : 'Fluid runs cooler than usual. Usually nothing to worry about.';
  } else if (wearTone === 'yellow') (word = 'Fluid wearing'), (reason = `Fluid wear is at ${Math.round(wear * 100)}% of Nissan\'s limit. Plan a fluid change.`);
  return { id: 'cvt', tone, word, reason, title: 'Transmission (CVT)', parts: { run, max, slip }, deg, wear, codes };
}

// ---- tire pressure ----
export const TIRES = [['tireFL', 'Front left'], ['tireFR', 'Front right'], ['tireRL', 'Rear left'], ['tireRR', 'Rear right']];
export function tireStatus(drives, setUp = true, specKpa = TIRE_SPEC_KPA) {
  const ev = TIRES.map(([k, name]) => ({ ...evaluate(drives, k), name }));
  const have = ev.filter((e) => e.now != null);
  if (!have.length) return { id: 'tires', tone: 'gray', title: 'Tire pressure', word: 'Not set up yet', reason: setUp ? 'Needs a drive with the app connected.' : 'Run the tire test once to turn this on.', tires: ev, parts: {} };
  const psi = (k) => k / 6.894757;
  const low = have.reduce((a, b) => (b.now < a.now ? b : a));
  const avgOthers = have.filter((e) => e !== low).reduce((s, e) => s + e.now, 0) / Math.max(1, have.length - 1);
  // A slow leak: one tire sliding down week after week (drift), or clearly lower than the other three.
  // Compared with the other tires, so cold weather (which lowers all four) isn't called a leak.
  const others = (e) => ev.filter((x) => x !== e && x.band);
  const leaking = ev.find((e) => e.band && e.drift < -14 && others(e).length && e.drift < others(e).reduce((s, x) => s + x.drift, 0) / others(e).length - 10);
  let tone = 'green';
  let word = 'Good';
  let reason = 'All four tires are at the right pressure.';
  if (have.some((e) => e.tone === 'red')) (tone = 'red'), (word = 'Low tire'), (reason = `${low.name} tire is very low (${Math.round(psi(low.now))} psi). Add air before driving far.`);
  else if (leaking) (tone = 'yellow'), (word = 'Slow leak?'), (reason = `${leaking.name} tire keeps losing air week after week. Have it checked for a nail.`);
  else if (have.length > 1 && avgOthers - low.now >= 20) (tone = 'yellow'), (word = 'One tire low'), (reason = `${low.name} tire is ${Math.round(psi(avgOthers - low.now))} psi lower than the others.`);
  else if (specKpa - low.now >= 28) (tone = 'yellow'), (word = 'Add air'), (reason = `${low.name} tire is at ${Math.round(psi(low.now))} psi. The door sticker says ${Math.round(psi(specKpa))}.`);
  return { id: 'tires', tone, title: 'Tire pressure', word, reason, tires: ev, low, parts: Object.fromEntries(ev.map((e) => [e.key, e])) };
}
