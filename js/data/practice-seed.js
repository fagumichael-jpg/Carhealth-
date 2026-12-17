// Six weeks of pretend history for practice mode, so the trend graphs and "normal" bands
// have something to show. The story: the battery's starting voltage began dropping 3 weeks
// ago, a small EVAP leak (P0456) set the engine light 3 days ago, and the right rear tire
// started losing air slowly about 10 days ago.

import * as store from './store.js';

const DAY = 86400000;

function rand(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

export async function seedPracticeHistory() {
  if ((await store.count('drives')) > 0) return false;
  const r = rand(42);
  const noise = (a) => (r() * 2 - 1) * a;
  const now = Date.now();
  const midnight = new Date().setHours(0, 0, 0, 0);
  const days = 42;
  for (let i = 0; i < days; i++) {
    const trips = r() < 0.3 ? 2 : 1;
    for (let k = 0; k < trips; k++) {
      const at = midnight - (days - i) * DAY + (8 + k * 6 + r() * 2) * 3600000;
      const crank = i < 21 ? 10.6 + noise(0.12) : 10.6 - (i - 21) * 0.032 + noise(0.06);
      const cold = k === 0;
      const ambient = 4 - i * 0.12 + noise(3);
      const mis3 = r() < 0.15 ? 1 : 0;
      const dur = Math.round(15 + r() * 30);
      const trace = fakeTrace(dur, cold, r);
      const tireBase = 228 + ambient * 0.6; // cold air = lower pressure, about 0.6 kPa per °C
      const leak = i >= 32 ? (i - 32) * 2.4 : 0;
      const km = Math.round(trace.reduce((a, p) => a + (p.speed * 10) / 3600, 0));
      await store.add('drives', {
        at,
        durationMin: dur,
        distanceKm: km,
        trace,
        ambient: Math.round(ambient),
        crankV: +crank.toFixed(2),
        restV: +(12.55 - (i > 21 ? (i - 21) * 0.006 : 0) + noise(0.05)).toFixed(2),
        idleV: +(14.1 + noise(0.18)).toFixed(2),
        driveV: +(13.6 + noise(0.4)).toFixed(2),
        warmupMin: cold ? +(7.1 + noise(0.4) - ambient * 0.03).toFixed(1) : null,
        runTemp: +(90.5 + noise(0.7)).toFixed(1),
        maxTemp: +(95 + noise(1.5)).toFixed(1),
        ltftB1: +(3.9 + noise(0.8)).toFixed(1),
        ltftB2: +(2.3 + noise(0.8)).toFixed(1),
        misfireTotal: mis3,
        idleRpm: Math.round(700 + noise(15)),
        idleThrottle: +(15.5 + noise(0.5)).toFixed(1),
        idleMaf: +(3.4 + noise(0.15)).toFixed(2),
        o2B1: +(0.78 + noise(0.04)).toFixed(2),
        o2B2: +(0.74 + noise(0.04)).toFixed(2),
        crankSec: +(1.1 + noise(0.12)).toFixed(1),
        parkDrop: k === 0 ? +(0.34 + noise(0.05)).toFixed(2) : null,
        idleTiming: Math.round(12 + noise(1)),
        evapRoom: k === 0 ? +Math.max(0.02, i < 28 ? 0.55 + noise(0.05) : 0.55 - (i - 28) * 0.04 + noise(0.03)).toFixed(2) : null,
        catB1: +(0.62 + noise(0.04)).toFixed(2),
        catB2: +(0.58 + noise(0.04)).toFixed(2),
        economy: +(11.4 + noise(0.7) + (ambient < 0 ? 0.6 : 0)).toFixed(1),
        cvtTemp: Math.round(78 + noise(2.5) + (dur > 35 ? 3 : 0)),
        cvtMax: Math.round(86 + noise(3)),
        cvtDeg: Math.round(44000 + i * 45 + k * 20),
        cvtSlip: +(1.2 + noise(0.3)).toFixed(1),
        tireFL: Math.round(tireBase + 3 + noise(2)),
        tireFR: Math.round(tireBase + noise(2)),
        tireRL: Math.round(tireBase - 2 + noise(2)),
        tireRR: Math.round(tireBase - 1 - leak + noise(2)),
        misfires: [1, 2, 3, 4, 5, 6].map((c) => ({ cyl: c, last: c === 3 ? mis3 : 0 })),
        practice: true,
      });
    }
  }
  // A clean scan each week, then the engine light 3 days ago.
  for (let w = 5; w >= 1; w--) {
    await store.add('scans', { at: now - w * 7 * DAY, stored: [], pending: [], permanent: [], mil: false, practice: true });
  }
  const ff = { code: 'P0456', speed: 0, coolant: 20, rpm: 1100, load: 21, ambient: 5, fuel: 62 };
  await store.add('scans', {
    at: midnight - 3 * DAY + 7.2 * 3600000,
    stored: [{ code: 'P0456', module: 'Engine', ecu: '7E8' }],
    pending: [],
    permanent: [{ code: 'P0456', module: 'Engine', ecu: '7E8' }],
    mil: true,
    monitors: ['misfire', 'fuel', 'components', 'catalyst', 'evap', 'o2', 'o2Heater', 'egr'].map((id) => ({ id, done: id !== 'evap' })),
    freeze: ff,
    distMil: 0,
    timeMil: 0,
    practice: true,
  });
  return true;
}

// A believable drive: some town stop-and-go, a stretch of highway, the engine warming up.
function fakeTrace(mins, cold, r) {
  const out = [];
  let speed = 0, temp = cold ? 5 : 70;
  const n = Math.round((mins * 60) / 10);
  for (let i = 0; i < n; i++) {
    const phase = i / n;
    const target = phase < 0.08 || phase > 0.93 ? 0 : phase > 0.35 && phase < 0.7 ? 100 : (i % 18 < 4 ? 0 : 50);
    speed += (target - speed) * 0.35 + (r() - 0.5) * 6;
    speed = Math.max(0, Math.min(125, speed));
    temp = Math.min(91 + (r() - 0.5) * 2, temp + (temp < 80 ? 2.2 : 0.4));
    const rpm = speed < 2 ? 680 + r() * 40 : 1100 + speed * 15 + (r() - 0.5) * 300;
    out.push({ t: i * 10, rpm: Math.round(rpm), speed: Math.round(speed), coolant: Math.round(temp), throttle: Math.round(speed < 2 ? 15 : 18 + speed * 0.12 + r() * 8) });
  }
  return out;
}
