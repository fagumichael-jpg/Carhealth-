import { Elm327, parseCan } from '../js/obd/elm327.js';
import { Obd, decodeDtc } from '../js/obd/obd.js';
import { SimTransport } from '../js/obd/transport-sim.js';
import assert from 'node:assert/strict';

let failed = 0;
async function t(name, fn) { try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); } }

await t('decode DTC', () => { assert.equal(decodeDtc(0x04, 0x56), 'P0456'); assert.equal(decodeDtc(0xC1, 0x00), 'U0100'); assert.equal(decodeDtc(0x01,0x71),'P0171'); });
await t('parse multi-frame VIN', () => {
  const r = parseCan('7E8 10 14 49 02 01 31 4E 34\n7E8 21 41 41 36 41 50 30 48\n7E8 22 43 30 30 30 30 30 30');
  assert.equal(r.length, 1); assert.equal(r[0].bytes.length, 20);
});

async function setup(scenario = 'evap') {
  const sim = new SimTransport({ scenario, autoStartMs: 300, latencyMs: 1 });
  await sim.connect();
  const elm = new Elm327(sim);
  await elm.init();
  const obd = new Obd(elm);
  await obd.loadSupported();
  return { sim, elm, obd };
}

await t('init + supported PIDs', async () => {
  const { elm, obd } = await setup();
  assert.equal(elm.isCan, true);
  assert.ok(obd.supported.has(0x0c)); assert.ok(obd.supported.has(0x42));
});
await t('codes stored/pending/permanent', async () => {
  const { obd } = await setup();
  assert.deepEqual((await obd.readCodes('03')).map(c => c.code), ['P0456']);
  assert.deepEqual((await obd.readCodes('07')).map(c => c.code), []);
  assert.deepEqual((await obd.readCodes('0A')).map(c => c.code), ['P0456']);
  const st = await obd.read('status'); assert.equal(st.mil, true); assert.equal(st.dtcCount, 1);
});
await t('many codes (multi-frame mode 03)', async () => {
  const { sim, obd } = await setup('misfire');
  sim.stored = ['P0303','P0300','P0171','P0174','P0456'];
  assert.deepEqual((await obd.readCodes('03')).map(c => c.code), sim.stored);
});
await t('freeze frame', async () => {
  const { obd } = await setup();
  const ff = await obd.readFreezeFrame();
  assert.equal(ff.code, 'P0456'); assert.equal(ff.coolant, 20); assert.equal(ff.rpm, 1100); assert.equal(Math.round(ff.fuel), 62);
});
await t('mode 6 misfires + catalyst', async () => {
  const { obd } = await setup('misfire');
  const m = await obd.readMisfires();
  assert.equal(m.length, 6); assert.equal(m[2].last, 48); assert.equal(m[0].last, 0);
  const c = await obd.readCatalyst(); assert.equal(c.length, 2); assert.ok(c[0].pass);
});
await t('VIN', async () => { const { obd } = await setup(); assert.equal(await obd.readVin(), '1N4AA6AP0HC000000'); });
await t('clear codes keeps permanent', async () => {
  const { obd } = await setup();
  assert.ok(await obd.clearCodes());
  assert.equal((await obd.readCodes('03')).length, 0);
  assert.equal((await obd.readCodes('0A')).length, 1);
});
await t('live values + cranking watch', async () => {
  const { obd } = await setup();
  const r = await obd.watchCranking({ timeoutMs: 5000 });
  assert.ok(r, 'saw a start'); assert.ok(r.crankV < 10.5 && r.crankV > 9.8, 'crank ' + r.crankV);
  const v = await obd.readMany(['rpm', 'coolant', 'ltftB1', 'ecuVolts', 'speed']);
  assert.ok(v.rpm > 500, 'rpm ' + v.rpm); assert.ok(Math.abs(v.ltftB1 - 3.9) < 1, 'ltft ' + v.ltftB1);
});
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
