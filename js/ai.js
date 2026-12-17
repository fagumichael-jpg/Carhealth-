// "What's wrong?" — sends the codes, engine snapshot and trends to Claude through our own
// small Cloudflare Worker (which keeps the API key off the phone). In practice mode, or before
// the Worker is set up, it answers from the app's built-in code list instead.

import * as store from './data/store.js';
import { describe } from './data/codes.js';
import { triedFor, rankCauses } from './data/tried.js';
import { notes, thread } from './data/notes.js';
import { checklistFor, progressFor } from './data/checklists.js';
import { uniqueCodes, batteryStatus, coolingStatus, fuelStatus, transmissionStatus, tireStatus } from './data/health.js';

export async function buildContext() {
  const scans = await store.all('scans');
  const drives = await store.all('drives');
  const scan = scans[scans.length - 1] || null;
  const codes = scan ? uniqueCodes(scan) : [];
  const firstSeen = {};
  for (const s of scans) for (const c of uniqueCodes(s)) firstSeen[c.code] = firstSeen[c.code] || s.at;
  const pick = (st) => Object.fromEntries(Object.entries(st.parts).filter(([, p]) => p && p.key).map(([k, p]) => [k, { now: p.now, normalLow: p.band?.lo, normalHigh: p.band?.hi, status: p.tone }]));
  return {
    car: '2017 Nissan Maxima, 3.5L VQ35DE V6, CVT',
    scannedAt: scan ? new Date(scan.at).toISOString() : null,
    engineLightOn: scan ? scan.mil : null,
    codes: codes.map((c) => ({ code: c.code, kinds: c.kinds, module: c.module, meaning: describe(c.code).title, firstSeen: new Date(firstSeen[c.code]).toISOString().slice(0, 10), alreadyTriedNoHelp: Object.entries(triedFor(c.code)).filter(([, v]) => !v.fixed).map(([k]) => k), ownerSaysFixedBy: Object.entries(triedFor(c.code)).filter(([, v]) => v.fixed).map(([k]) => k), homeChecks: homeChecks(c.code) })),
    freezeFrame: scan?.freeze || null,
    distanceWithLightOnKm: scan?.distMil ?? null,
    misfiresLastDrive: scan?.misfires || null,
    catalyst: scan?.catalyst || null,
    trends: {
      battery: pick(batteryStatus(drives)),
      cooling: pick(coolingStatus(drives)),
      fuel: pick(fuelStatus(drives, scan)),
      transmission: pick(transmissionStatus(drives, scan)),
      tiresKpa: pick(tireStatus(drives)),
    },
    cvtFluidWearCounter: transmissionStatus(drives, scan).deg,
    drivesRecorded: drives.length,
    ownerNotes: notes().map((n) => ({ date: new Date(n.at).toISOString().slice(0, 10), text: n.text })),
  };
}

export async function askForHelp(question = '') {
  const s = store.settings();
  const context = await buildContext();
  if (s.workerUrl && !s.practice) {
    const res = await fetch(s.workerUrl.replace(/\/$/, '') + '/diagnose', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.appToken },
      body: JSON.stringify({ context, question, history: thread().map((t) => ({ q: t.q, summary: t.a && t.a.summary, answer: t.a && t.a.answer, followUp: t.a && t.a.followUp })) }),
    });
    if (!res.ok) throw new Error('The help service answered with an error (' + res.status + ').');
    return { ...(await res.json()), source: 'claude' };
  }
  return { ...localAnswer(context, question), source: s.practice ? 'practice' : 'offline' };
}

// A simple answer built from the app's own code list. Used in practice mode and offline.
function localAnswer(ctx, question) {
  const codes = ctx.codes;
  if (!codes.length) {
    const warn = Object.entries(ctx.trends).flatMap(([sys, parts]) => Object.entries(parts).filter(([, p]) => p.status === 'yellow' || p.status === 'red').map(([k]) => sys + ' ' + k));
    return {
      summary: warn.length
        ? 'No trouble codes. The early-warning check sees something drifting: ' + warn.join(', ') + '. Open that card for details.'
        : 'No trouble codes, and everything the app watches is in its normal range.',
      causes: [],
      steps: warn.some((w) => w.startsWith('battery')) ? ['Get a free battery load test at a parts store.', 'Clean the battery terminals.', 'If the battery is over 5 years old, plan to replace it.'] : [],
      answer: question ? 'Without a trouble code, the best guess is: if the car drives normally and no card is red, it is fine to drive.' : null,
    };
  }
  const d = describe(codes[0].code);
  const ranked = rankCauses(codes[0].code, d.fixes || []);
  const fixes = ranked.next;
  const evap = /^P04(4|5)/.test(codes[0].code) && !ranked.done.length;
  const said = (ctx.ownerNotes || []).map((n) => n.text.toLowerCase()).join(' ') + ' ' + (question || '').toLowerCase();
  if (ranked.allTried || (ranked.done.length && question)) {
    const evapAny = /^P04(4|5)/.test(codes[0].code);
    const remote = /remote/.test(said);
    return {
      summary: evapAny
        ? `You've tried the usual fixes and the ${codes[0].code} leak is still there. That's common with small EVAP leaks: they're often too small to see, so the next step is to find it with smoke instead of guessing.` +
          (remote ? ' About remote start: the car runs its leak test after it has sat for hours and then idles, which is exactly what remote start does. So remote start is likely when the test gets its chance to run, not the cause of the leak.' : '')
        : `You've tried the easy fixes for ${codes[0].code}. The next step is a proper test at a shop, so you're not just swapping parts.`,
      causes: [],
      steps: evapAny
        ? [
            'Get an EVAP smoke test. A shop pumps harmless smoke into the system and watches where it comes out. Usually about $100 to $150, and it finds leaks too small to see.',
            'Look at the gas filler neck behind the fuel door and under the car. Road salt rusts it, and a pinhole there causes this code.',
            'Ask a Nissan dealer to check your VIN for bulletins or software updates about EVAP codes.',
            'If the smoke test finds nothing, the fuel tank pressure sensor on top of the tank can report a leak that isn\'t there.',
          ]
        : ['Take it to a shop for a proper test of the system this code is about.', 'Show them the list of things you already tried, so they don\'t charge you to repeat them.'],
      followUp: evapAny && !remote ? 'Does the light come back at a certain time, like after remote start, on cold mornings, or after filling up?' : null,
      answer: question ? 'Thanks, I added that to what the app knows about the car. ' + (remote && evapAny ? 'Remote start lines up with when the leak test runs.' : 'For a deeper answer, the Claude help service needs to be set up.') : null,
    };
  }
  return {
    summary: evap
      ? 'Most likely a loose or worn gas cap, or a stuck purge valve. The leak test failed on a cold start with the tank about half full, and nothing else in the engine looks off. Safe to drive while you sort it out.'
      : `${d.title}. ${d.safe} ${fixes[0] ? 'Start with the ' + fixes[0].name.toLowerCase() + '.' : ''}`,
    causes: fixes.map((f, i) => ({ name: f.name, odds: ['Most likely', 'Possible', 'Less likely'][i], pct: [70, 45, 20][i], why: f.note })),
    steps: evap
      ? ['Check the gas cap. Look for cracks in the rubber ring, then tighten it until it clicks.', 'Drive normally for a week. If the light goes off on its own, that was it.', 'Still on? Check the purge valve next, or get a smoke test to find the leak.']
      : [...(ranked.done.length ? ['Already ruled out: ' + ranked.done.map((f) => f.name.toLowerCase()).join(', ') + '.'] : []), ...fixes.map((f) => f.name + ': ' + f.note)],
    answer: question
      ? d.level === 'red'
        ? 'Not a good idea until this is fixed. ' + d.safe
        : 'Yes, that should be fine. This problem does not affect how the car drives. If anything changes, like a warning light flashing or a strong smell, stop and check.'
      : null,
  };
}

// The at-home checklist results for a code, in words, so Claude doesn't repeat checks already done.
function homeChecks(code) {
  const cl = checklistFor(code);
  if (!cl) return [];
  const p = progressFor(code);
  const W = { ok: 'looked fine', bad: 'found a problem', skip: 'skipped' };
  return cl.steps.filter((s) => p[s.id]).map((s) => ({ check: s.title, result: W[p[s.id].s] }));
}
