// Standard OBD-II requests and decoders (SAE J1979).
// Everything here returns plain numbers in metric units. The screens convert for display.

import { sleep } from './elm327.js';

// The engine computer answers on 7E8 (CAN). Others (like the CVT on 7E9) may answer too.
const ENGINE_IDS = ['7E8', '18DAF110', '10'];
const MODULE_NAMES = { '7E8': 'Engine', '7E9': 'Transmission', '7EA': 'Hybrid/other', '18DAF110': 'Engine', '18DAF118': 'Transmission' };
export const moduleName = (ecu) => MODULE_NAMES[ecu] || 'Module ' + ecu;

const pickEngine = (answers) => answers.find((a) => ENGINE_IDS.includes(a.ecu)) || answers[0];

// Mode 01 PIDs we use. f gets the data bytes after the PID byte.
export const PIDS = {
  0x01: {
    key: 'status',
    f: (d) => {
      // Self-test ("readiness monitor") status: which tests this car has, and which finished since codes were cleared.
      const B = d[1] || 0, C = d[2] || 0, D = d[3] || 0;
      const mon = [];
      const add = (id, has, notDone) => has && mon.push({ id, done: !notDone });
      add('misfire', B & 0x01, B & 0x10);
      add('fuel', B & 0x02, B & 0x20);
      add('components', B & 0x04, B & 0x40);
      if (!(B & 0x08)) {
        ['catalyst', 'heatedCatalyst', 'evap', 'secondaryAir', 'acRefrigerant', 'o2', 'o2Heater', 'egr'].forEach((id, i) => add(id, C & (1 << i), D & (1 << i)));
      }
      return { mil: !!(d[0] & 0x80), dtcCount: d[0] & 0x7f, monitors: mon };
    },
  },
  0x04: { key: 'load', unit: '%', f: (d) => (d[0] * 100) / 255 },
  0x05: { key: 'coolant', unit: '°C', f: (d) => d[0] - 40 },
  0x06: { key: 'stftB1', unit: '%', f: (d) => (d[0] - 128) * (100 / 128) },
  0x07: { key: 'ltftB1', unit: '%', f: (d) => (d[0] - 128) * (100 / 128) },
  0x08: { key: 'stftB2', unit: '%', f: (d) => (d[0] - 128) * (100 / 128) },
  0x09: { key: 'ltftB2', unit: '%', f: (d) => (d[0] - 128) * (100 / 128) },
  0x0b: { key: 'map', unit: 'kPa', f: (d) => d[0] },
  0x0c: { key: 'rpm', unit: 'RPM', f: (d) => (d[0] * 256 + d[1]) / 4 },
  0x0d: { key: 'speed', unit: 'km/h', f: (d) => d[0] },
  0x0e: { key: 'timing', unit: '°', f: (d) => d[0] / 2 - 64 },
  0x0f: { key: 'iat', unit: '°C', f: (d) => d[0] - 40 },
  0x10: { key: 'maf', unit: 'g/s', f: (d) => (d[0] * 256 + d[1]) / 100 },
  0x11: { key: 'throttle', unit: '%', f: (d) => (d[0] * 100) / 255 },
  0x14: { key: 'o2B1S1', unit: 'V', f: (d) => d[0] / 200 },
  0x15: { key: 'o2B1S2', unit: 'V', f: (d) => d[0] / 200 },
  0x18: { key: 'o2B2S1', unit: 'V', f: (d) => d[0] / 200 },
  0x19: { key: 'o2B2S2', unit: 'V', f: (d) => d[0] / 200 },
  0x1f: { key: 'runTime', unit: 's', f: (d) => d[0] * 256 + d[1] },
  0x21: { key: 'distMil', unit: 'km', f: (d) => d[0] * 256 + d[1] },
  0x2f: { key: 'fuel', unit: '%', f: (d) => (d[0] * 100) / 255 },
  0x30: { key: 'warmups', unit: '', f: (d) => d[0] },
  0x31: { key: 'distClear', unit: 'km', f: (d) => d[0] * 256 + d[1] },
  0x33: { key: 'baro', unit: 'kPa', f: (d) => d[0] },
  0x42: { key: 'ecuVolts', unit: 'V', f: (d) => (d[0] * 256 + d[1]) / 1000 },
  0x46: { key: 'ambient', unit: '°C', f: (d) => d[0] - 40 },
  0x4d: { key: 'timeMil', unit: 'min', f: (d) => d[0] * 256 + d[1] },
  0x4e: { key: 'timeClear', unit: 'min', f: (d) => d[0] * 256 + d[1] },
};
export const PID_BY_KEY = Object.fromEntries(Object.entries(PIDS).map(([k, v]) => [v.key, Number(k)]));

const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

export class Obd {
  constructor(elm) {
    this.elm = elm;
    this.supported = new Set();
  }

  async loadSupported() {
    this.supported.clear();
    for (const base of [0x00, 0x20, 0x40, 0x60]) {
      if (base && !this.supported.has(base)) break;
      const a = pickEngine(await this.elm.request('01' + hex2(base)));
      if (!a || a.bytes[0] !== 0x41) break;
      const d = a.bytes.slice(2, 6);
      for (let i = 0; i < 32; i++) if (d[i >> 3] & (0x80 >> (i & 7))) this.supported.add(base + i + 1);
    }
    return this.supported;
  }

  has(key) {
    const pid = PID_BY_KEY[key];
    return !this.supported.size || this.supported.has(pid);
  }

  async read(key) {
    const pid = PID_BY_KEY[key];
    if (pid == null || !this.has(key)) return null;
    const a = pickEngine(await this.elm.request('01' + hex2(pid)));
    if (!a || a.bytes[0] !== 0x41 || a.bytes[1] !== pid) return null;
    return PIDS[pid].f(a.bytes.slice(2));
  }

  async readMany(keys) {
    const out = {};
    for (const k of keys) {
      try {
        out[k] = await this.read(k);
      } catch {
        out[k] = null;
      }
    }
    return out;
  }

  // mode: '03' stored, '07' pending, '0A' permanent
  async readCodes(mode) {
    const answers = await this.elm.request(mode, 6000);
    const expect = parseInt(mode, 16) + 0x40;
    const out = [];
    for (const a of answers) {
      if (a.bytes[0] !== expect) continue;
      let body = a.bytes.slice(1);
      // On CAN the first byte is the number of codes.
      if (this.elm.isCan) body = body.slice(1);
      for (let i = 0; i + 1 < body.length; i += 2) {
        const code = decodeDtc(body[i], body[i + 1]);
        if (code) out.push({ code, ecu: a.ecu, module: moduleName(a.ecu) });
      }
    }
    return out;
  }

  async readFreezeFrame() {
    const trig = pickEngine(await this.elm.request('020200'));
    if (!trig || trig.bytes[0] !== 0x42) return null;
    const code = decodeDtc(trig.bytes[3], trig.bytes[4]);
    if (!code) return null;
    const ff = { code };
    for (const key of ['speed', 'coolant', 'rpm', 'load', 'ambient', 'iat', 'fuel', 'stftB1', 'ltftB1', 'stftB2', 'ltftB2', 'runTime']) {
      const pid = PID_BY_KEY[key];
      const a = pickEngine(await this.elm.request('02' + hex2(pid) + '00').catch(() => []));
      if (a && a.bytes[0] === 0x42 && a.bytes[1] === pid) ff[key] = PIDS[pid].f(a.bytes.slice(3));
    }
    return ff;
  }

  async clearCodes() {
    const answers = await this.elm.request('04', 8000);
    return answers.some((a) => a.bytes[0] === 0x44);
  }

  async readVin() {
    const a = pickEngine(await this.elm.request('0902', 6000));
    if (!a || a.bytes[0] !== 0x49) return null;
    const chars = a.bytes.slice(3).filter((b) => b >= 0x30 && b <= 0x5a);
    return String.fromCharCode(...chars).slice(-17) || null;
  }

  // Mode 06 on CAN: [0x46, MID, then groups of 9: TID, unit, value(2), min(2), max(2)]
  async readMode6(mid) {
    const a = pickEngine(await this.elm.request('06' + hex2(mid), 5000).catch(() => []));
    if (!a || a.bytes[0] !== 0x46) return [];
    const out = [];
    const b = a.bytes;
    for (let i = 1; i + 8 < b.length; i += 9) {
      const m = b[i];
      const tid = b[i + 1];
      const unit = b[i + 2];
      const v = (b[i + 3] << 8) | b[i + 4];
      const min = (b[i + 5] << 8) | b[i + 6];
      const max = (b[i + 7] << 8) | b[i + 8];
      out.push({ mid: m, tid, unit, value: v, min, max });
    }
    return out;
  }

  // Misfires: monitor IDs A2..A7 are cylinders 1..6. TID 0B = average over last 10 drives, 0C = last drive.
  async readMisfires(cylinders = 6) {
    const per = [];
    let any = false;
    for (let c = 0; c < cylinders; c++) {
      const rows = await this.readMode6(0xa2 + c);
      const last = rows.find((r) => r.tid === 0x0c);
      const avg = rows.find((r) => r.tid === 0x0b);
      if (last || avg) any = true;
      per.push({ cyl: c + 1, last: last ? last.value : null, avg: avg ? avg.value : null });
    }
    return any ? per : null;
  }

  // Catalyst monitor results (MID 21 = bank 1, 22 = bank 2).
  async readCatalyst() {
    const out = [];
    for (const [mid, bank] of [[0x21, 1], [0x22, 2]]) {
      const rows = await this.readMode6(mid);
      const r = rows[0];
      if (r) out.push({ bank, value: r.value, min: r.min, max: r.max, pass: r.value >= r.min && r.value <= r.max });
    }
    return out;
  }

  // EVAP leak tests (MIDs 39-3D: cap-off, 0.090", 0.040", 0.020" leak and purge flow).
  // Returns how much room the tightest test has before failing (0 = failing, 1 = lots), or null if not reported.
  async readEvap() {
    let room = null;
    for (let mid = 0x39; mid <= 0x3d; mid++) {
      const rows = await this.readMode6(mid);
      for (const r of rows) {
        if (!(r.max > r.min)) continue;
        const m = Math.max(0, Math.min(1, Math.min(r.value - r.min, r.max - r.value) / ((r.max - r.min) / 2)));
        room = room == null ? m : Math.min(room, m);
      }
    }
    return room;
  }

  // Front O2 / air-fuel sensor self-tests (monitor IDs 01 = bank 1, 05 = bank 2).
  // Returns how much room each has before failing, 0 (failing) to 1 (lots of room).
  async readO2Margins() {
    const out = {};
    for (const [mid, key] of [[0x01, 'o2B1'], [0x05, 'o2B2']]) {
      const rows = await this.readMode6(mid);
      if (!rows.length) continue;
      const m = Math.min(...rows.map((r) => (r.max > r.min ? Math.min(r.value - r.min, r.max - r.value) / ((r.max - r.min) / 2) : 1)));
      out[key] = Math.max(0, Math.min(1, m));
    }
    return out;
  }

  // Watch the battery while the engine starts. Call this with the engine OFF.
  // Resolves with the lowest voltage seen, once RPM shows the engine is running.
  async watchCranking({ timeoutMs = 120000, onTick } = {}) {
    const start = Date.now();
    let min = Infinity;
    let before = null;
    let dipAt = null;
    let n = 0;
    while (Date.now() - start < timeoutMs) {
      const v = await this.elm.voltage().catch(() => null);
      if (v != null) {
        if (before == null) before = v;
        min = Math.min(min, v);
        if (dipAt == null && v < before - 0.5) dipAt = Date.now();
        onTick && onTick(v);
      }
      // Only ask RPM every few samples so the voltage sampling stays fast.
      // After the dip, the voltage jumps back up as the alternator kicks in.
      n++;
      if (n % 6 === 0 || (v != null && min < before - 0.8 && v > min + 1)) {
        const rpm = await this.read('rpm').catch(() => null);
        if (rpm && rpm > 400) return { crankV: min, restV: before, crankSec: dipAt ? Math.round((Date.now() - dipAt) / 100) / 10 : null };
      }
      await sleep(40);
    }
    return null;
  }
}

export function decodeDtc(a, b) {
  if (a == null || b == null || (a === 0 && b === 0)) return null;
  const letter = 'PCBU'[a >> 6];
  const d1 = (a >> 4) & 0x03;
  const rest = ((a & 0x0f).toString(16) + hex2(b)).toUpperCase();
  return letter + d1 + rest;
}

export function encodeDtc(code) {
  const letter = 'PCBU'.indexOf(code[0]);
  const d1 = parseInt(code[1], 16);
  const a = (letter << 6) | (d1 << 4) | parseInt(code[2], 16);
  const b = parseInt(code.slice(3), 16);
  return [a, b];
}
