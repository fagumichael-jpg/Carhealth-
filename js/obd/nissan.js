// Nissan-specific requests: the CVT computer (TCM) and the tire pressure sensors (in the BCM).
// Standard OBD-II doesn't cover these, and Nissan doesn't publish the requests, so this file
// works in two steps:
//   1. probe(): asks each module a list of likely questions and saves the raw answers.
//   2. The app decodes the answers with the layouts below. The person confirms on the
//      Test screen that the numbers match the dashboard (tires) or make sense (CVT),
//      and only then are they used for the cards. Raw answers can be copied out so the
//      layouts can be corrected if this car answers differently.

import { sleep } from './elm327.js';

// Who to talk to. tx = the address we send to, rx = the address that answers.
export const MODULES = {
  tcm: { name: 'Transmission (CVT)', tx: '7E1', rx: '7E9' },
  bcm: { name: 'Body (tire pressure)', tx: '745', rx: '765' },
};

// Questions to try on each module. 10C0 opens Nissan's diagnostic session. 21xx are Nissan
// "local identifier" reads (data lists). 2180 is the part number. 1902FF / 1800FF00 ask for codes.
export const PROBE = {
  tcm: ['10C0', '2101', '2102', '2103', '2104', '2105', '2106', '2107', '2110', '2180', '1902FF', '1800FF00'],
  bcm: ['10C0', '2101', '2102', '2103', '2104', '2105', '2106', '2107', '2108', '2110', '2113', '2180', '1902FF', '1800FF00'],
};

// Nissan's CVT fluid wear counter: a fluid change is suggested around 210,000.
// (Forum report of the service manual figure. Confirm against the manual when we can.)
export const CVT_DETERIORATION_LIMIT = 210000;

const KPA_PER_PSI = 6.894757;

// Run a few requests against one module, then put the adapter back to talking to the engine.
function withModule(elm, mod, fn) {
  return elm.exclusive((own) => onModule(own, mod, fn));
}
async function onModule(elm, mod, fn) {
  const m = MODULES[mod];
  const at = (c) => elm.send(c).catch(() => '');
  await at('ATSH' + m.tx);
  await at('ATCRA' + m.rx);
  // Multi-frame answers need the "go ahead" frame sent to the right module.
  await at('ATFCSH' + m.tx);
  await at('ATFCSD300000');
  await at('ATFCSM1');
  try {
    return await fn(elm);
  } finally {
    await at('ATFCSM0');
    await at('ATCRA');
    await at('ATSH7DF');
  }
}

async function ask(elm, hex) {
  try {
    const answers = await elm.request(hex, 3000);
    return answers[0] ? answers[0].bytes : null;
  } catch {
    return null;
  }
}

const toHex = (bytes) => (bytes ? bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') : null);

// Ask every question on the list and keep the raw answers.
export async function probe(elm, { onStep = () => {} } = {}) {
  const out = { at: Date.now(), answers: {} };
  for (const mod of Object.keys(PROBE)) {
    onStep(MODULES[mod].name);
    out.answers[mod] = {};
    await withModule(elm, mod, async (own) => {
      for (const req of PROBE[mod]) {
        const b = await ask(own, req);
        out.answers[mod][req] = toHex(b);
        await sleep(30);
      }
    });
  }
  out.cvt = decodeCvt(out.answers.tcm);
  out.tires = findTires(out.answers.bcm);
  return out;
}

const fromHex = (s) => (s ? s.split(' ').map((h) => parseInt(h, 16)) : null);
// A good answer starts with the request's service + 0x40 and repeats the identifier.
function payload(answers, req) {
  const b = fromHex(answers && answers[req]);
  if (!b || b[0] !== parseInt(req.slice(0, 2), 16) + 0x40) return null;
  return b.slice(2);
}

// CVT data list layout, as used by Jatco CVTs (JF011E family) and read by apps like CVTz50.
// The Maxima's JF017E may differ: that's what the Test screen confirms.
//   2103: A primary pulley speed /32, B secondary /64, E ratio x100, byte 13 temperature count.
//   2110: bytes 1-3 (AB*65536+AC*256+AD) fluid deterioration counter.
export function decodeCvt(answers) {
  const d = payload(answers, '2103');
  const w = payload(answers, '2110');
  const out = { temp: null, deg: null, primary: null, secondary: null, ratio: null };
  if (d && d.length > 13) {
    const n = d[13];
    const t = 0.000000002344 * n ** 5 - 0.000001387 * n ** 4 + 0.0003193 * n ** 3 - 0.03501 * n ** 2 + 2.302 * n - 36.6;
    if (t > -40 && t < 160) out.temp = Math.round(t * 10) / 10;
    out.primary = d[0] * 32;
    out.secondary = d[1] * 64;
    const r = d[4] / 100;
    if (r >= 0.3 && r <= 2.7) out.ratio = r;
  }
  if (w && w.length > 3) {
    const v = w[1] * 65536 + w[2] * 256 + w[3];
    if (v >= 0 && v < 400000) out.deg = v;
  }
  return out;
}

// Common ways a body computer reports tire pressure, one byte per tire.
const TIRE_SCALES = [
  { id: 'kpa1.373', f: (x) => x * 1.373 }, // Schrader-style: 1.373 kPa per count
  { id: 'kpa2.5', f: (x) => x * 2.5 },
  { id: 'psi0.25', f: (x) => x * 0.25 * KPA_PER_PSI },
  { id: 'kpa1', f: (x) => x },
  { id: 'psi1', f: (x) => x * KPA_PER_PSI },
];

// Look through the body computer's answers for four bytes in a row that read like four tire
// pressures (all between 20 and 50 psi, within 8 psi of each other). Best guesses first.
export function findTires(answers) {
  const found = [];
  for (const req of Object.keys(answers || {})) {
    const p = payload(answers, req);
    if (!p || !/^21/.test(req)) continue;
    for (let off = 0; off + 3 < p.length; off++) {
      for (const sc of TIRE_SCALES) {
        const kpa = p.slice(off, off + 4).map(sc.f);
        const psi = kpa.map((k) => k / KPA_PER_PSI);
        if (psi.every((x) => x >= 20 && x <= 50) && Math.max(...psi) - Math.min(...psi) <= 8) {
          found.push({ req, off, scale: sc.id, kpa: kpa.map((k) => Math.round(k)), spread: Math.max(...psi) - Math.min(...psi) });
        }
      }
    }
  }
  // Prefer the usual Nissan scaling, then the tightest group.
  const rank = (c) => TIRE_SCALES.findIndex((s) => s.id === c.scale) * 10 + c.spread;
  return found.sort((a, b) => rank(a) - rank(b)).slice(0, 6);
}

// ---- reading during a drive, once the person has confirmed the layout ----

export async function readCvt(elm) {
  return withModule(elm, 'tcm', async (own) => {
    const answers = { '2103': toHex(await ask(own, '2103')), '2110': toHex(await ask(own, '2110')) };
    return decodeCvt(answers);
  });
}

// profile = { req, off, scale } picked on the Test screen. Order: front left, front right, rear left, rear right.
export async function readTires(elm, profile) {
  if (!profile) return null;
  const sc = TIRE_SCALES.find((s) => s.id === profile.scale);
  if (!sc) return null;
  return withModule(elm, 'bcm', async (own) => {
    const b = await ask(own, profile.req);
    const p = payload({ [profile.req]: toHex(b) }, profile.req);
    if (!p || p.length < profile.off + 4) return null;
    const kpa = p.slice(profile.off, profile.off + 4).map((x) => Math.round(sc.f(x)));
    if (kpa.some((k) => k < 50 || k > 450)) return null;
    return { FL: kpa[0], FR: kpa[1], RL: kpa[2], RR: kpa[3] };
  });
}

export const toPsi = (kpa) => kpa / KPA_PER_PSI;
export const fromPsi = (psi) => psi * KPA_PER_PSI;

// The text to copy out and send, so the layouts can be checked against this car.
export function probeReport(p) {
  const lines = [`Car health: Nissan module test, ${new Date(p.at).toISOString()}`];
  for (const mod of Object.keys(p.answers)) {
    lines.push(`[${MODULES[mod].tx} -> ${MODULES[mod].rx}] ${MODULES[mod].name}`);
    for (const [req, ans] of Object.entries(p.answers[mod])) lines.push(`  ${req}: ${ans || 'no answer'}`);
  }
  lines.push('CVT decoded: ' + JSON.stringify(p.cvt));
  lines.push('Tire guesses: ' + JSON.stringify(p.tires));
  if (p.live) lines.push('Engine at the time: ' + JSON.stringify(p.live));
  return lines.join('\n');
}
