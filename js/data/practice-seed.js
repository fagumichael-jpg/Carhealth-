// Six weeks of pretend history for practice mode, so the trend graphs and "normal" bands
// have something to show. The story: the battery's starting voltage began dropping 3 weeks
// ago, and a small EVAP leak (P0456) set the engine light 3 days ago.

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
      await store.add('drives', {
        at,
        durationMin: Math.round(15 + r() * 30),
        distanceKm: Math.round(8 + r() * 30),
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
        economy: +(11.4 + noise(0.7) + (ambient < 0 ? 0.6 : 0)).toFixed(1),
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
    freeze: ff,
    distMil: 0,
    timeMil: 0,
    practice: true,
  });
  return true;
}
