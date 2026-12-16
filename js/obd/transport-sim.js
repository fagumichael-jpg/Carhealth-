// A pretend car + pretend ELM327 adapter, for practice while the real adapter ships.
// It answers the same text commands a real ELM327 would, with the same formatting
// (CAN headers, ISO-TP multi-frame answers, "NO DATA", etc.), so the whole app is
// exercised exactly as it will be on the real Maxima.

import { encodeDtc } from './obd.js';

export const SCENARIOS = {
  evap: { label: 'Small EVAP leak (P0456)', stored: ['P0456'], pending: [], permanent: ['P0456'], mil: true },
  healthy: { label: 'Everything normal', stored: [], pending: [], permanent: [], mil: false },
  misfire: { label: 'Misfire on cylinder 3', stored: ['P0303', 'P0300'], pending: ['P0303'], permanent: ['P0303'], mil: true, misfireCyl: 3 },
  overheat: { label: 'Running hot', stored: [], pending: ['P0217'], permanent: [], mil: false, hot: true },
  battery: { label: 'Weak battery', stored: [], pending: [], permanent: [], mil: false, weakBattery: true },
  lean: { label: 'Vacuum leak (P0171, P0174)', stored: ['P0171', 'P0174'], pending: [], permanent: ['P0171'], mil: true, lean: true },
};

const hex = (n) => (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class SimTransport {
  constructor({ scenario = 'evap', autoStartMs = 4000, timeScale = 1, latencyMs = 25, ambient = 2 } = {}) {
    this.name = 'Practice car';
    this.scenarioKey = SCENARIOS[scenario] ? scenario : 'evap';
    this.autoStartMs = autoStartMs;
    this.timeScale = timeScale;
    this.latencyMs = latencyMs;
    this.ambient = ambient;
    this.dataCb = () => {};
    this.discCb = () => {};
    this.flags = { echo: true, headers: false, spaces: true };
    this.connected = false;
    this.reset();
  }

  reset() {
    const s = SCENARIOS[this.scenarioKey];
    this.stored = [...s.stored];
    this.pending = [...s.pending];
    this.permanent = [...s.permanent];
    this.mil = s.mil;
    this.engineOn = false;
    this.startAt = null;
    this.crankUntil = 0;
  }

  get s() {
    return SCENARIOS[this.scenarioKey];
  }

  onData(cb) {
    this.dataCb = cb;
  }
  onDisconnect(cb) {
    this.discCb = cb;
  }
  async pick() {
    return { id: 'sim', name: this.name };
  }
  async connect() {
    this.connected = true;
    this.connectedAt = Date.now();
    if (this.autoStartMs != null) {
      clearTimeout(this.startTimer);
      this.startTimer = setTimeout(() => this.startEngine(), this.autoStartMs);
    }
    return true;
  }
  async disconnect() {
    this.connected = false;
    clearTimeout(this.startTimer);
    this.discCb();
  }

  startEngine() {
    if (this.engineOn || !this.connected) return;
    this.crankUntil = Date.now() + 1100;
    setTimeout(() => {
      this.engineOn = true;
      this.startAt = Date.now();
    }, 1100);
  }
  stopEngine() {
    this.engineOn = false;
    this.startAt = null;
  }

  // Seconds since engine start, sped up by timeScale.
  elapsed() {
    return this.startAt ? ((Date.now() - this.startAt) / 1000) * this.timeScale : 0;
  }

  // ---- the pretend car's live values ----
  live() {
    const t = this.elapsed();
    const now = Date.now() / 1000;
    const on = this.engineOn;
    const s = this.s;
    // Driving pattern: idle 40s, then a loop of town and highway driving.
    let speed = 0;
    if (on && t > 40) {
      const c = (t - 40) % 420;
      if (c < 120) speed = 50 + 8 * Math.sin(c / 9);
      else if (c < 150) speed = Math.max(0, 50 - (c - 120) * 2);
      else if (c < 170) speed = 0;
      else if (c < 200) speed = (c - 170) * 3.4;
      else if (c < 380) speed = 100 + 4 * Math.sin(c / 13);
      else speed = Math.max(0, 100 - (c - 380) * 2.5);
    }
    speed = Math.max(0, speed);
    const gear = speed < 1 ? 0 : 1;
    const rpm = !on ? 0 : gear ? 1250 + speed * 13 + 40 * Math.sin(now * 2.1) : (t < 60 ? 1150 - t * 7 : 700) + 20 * Math.sin(now * 1.7);
    const warm = s.hot ? 112 : 90;
    const coolant = !on
      ? this.ambient
      : clamp(this.ambient + (warm - this.ambient) * (1 - Math.exp(-t / 160)), -40, warm) + (t > 600 ? Math.sin(now / 9) : 0);
    const load = !on ? 0 : clamp(18 + speed * 0.25 + 6 * Math.sin(now * 0.7), 10, 85);
    const maf = !on ? 0 : clamp(3.4 + (rpm - 700) * 0.006 + speed * 0.12, 0, 200);
    const lean = s.lean ? (speed > 1 ? 4 : 14) : 0;
    const stft1 = on && t > 20 ? 2 * Math.sin(now * 3.1) + 0.5 : 0;
    const stft2 = on && t > 20 ? 2 * Math.sin(now * 2.7 + 1) : 0;
    const ltft1 = on ? 3.9 + lean : 3.9;
    const ltft2 = on ? 2.3 + lean : 2.3;
    let volts;
    if (Date.now() < this.crankUntil) volts = s.weakBattery ? 9.2 : 10.15 + 0.1 * Math.random();
    else if (!on) volts = s.weakBattery ? 12.1 : 12.5;
    else if (speed < 1) volts = 14.1 + 0.06 * Math.sin(now);
    else volts = 13.6 + 0.6 * Math.sin(now / 11); // Nissan varies charging on purpose
    const timing = !on ? 0 : speed < 1 ? 12 + Math.sin(now) : 22 + speed * 0.08;
    const o2s1 = on && t > 30 ? 0.45 + 0.38 * Math.sin(now * 7.3) : 0.45;
    const o2s2 = on && t > 60 ? 0.68 + 0.03 * Math.sin(now) : 0.45;
    const fuel = 62 - (t / 3600) * 4;
    return { speed, rpm, coolant, load, maf, stft1, stft2, ltft1, ltft2, volts, timing, o2s1, o2s2, fuel, t, on };
  }

  // ---- adapter ----
  async write(text) {
    if (!this.connected) throw new Error('Not connected');
    const cmd = text.replace(/[\r\n]/g, '').trim().toUpperCase().replace(/\s+/g, '');
    const reply = this.handle(cmd);
    const out = (this.flags.echo ? cmd + '\r' : '') + reply + '\r\r>';
    await new Promise((r) => setTimeout(r, this.latencyMs * (0.6 + Math.random() * 0.8)));
    // Real adapters send replies in small BLE packets. Do the same.
    for (let i = 0; i < out.length; i += 20) this.dataCb(out.slice(i, i + 20));
  }

  handle(cmd) {
    if (cmd.startsWith('AT')) return this.at(cmd.slice(2));
    if (!/^[0-9A-F]+$/.test(cmd) || cmd.length % 2) return '?';
    const bytes = cmd.match(/../g).map((h) => parseInt(h, 16));
    const answers = this.obd(bytes);
    if (!answers.length) return 'NO DATA';
    return answers.map(([ecu, payload]) => this.frame(ecu, payload)).join('\r');
  }

  at(c) {
    const f = this.flags;
    if (c === 'Z') {
      Object.assign(f, { echo: true, headers: false, spaces: true });
      return '\rELM327 v1.5';
    }
    if (c === 'I') return 'ELM327 v1.5';
    if (c === 'E0') return (f.echo = false), 'OK';
    if (c === 'E1') return (f.echo = true), 'OK';
    if (c === 'H0') return (f.headers = false), 'OK';
    if (c === 'H1') return (f.headers = true), 'OK';
    if (c === 'S0') return (f.spaces = false), 'OK';
    if (c === 'S1') return (f.spaces = true), 'OK';
    if (c === 'DPN') return 'A6';
    if (c === 'DP') return 'AUTO, ISO 15765-4 (CAN 11/500)';
    if (c === 'RV') return this.live().volts.toFixed(1) + 'V';
    return 'OK';
  }

  frame(ecu, payload) {
    const sp = this.flags.spaces ? ' ' : '';
    const pad = (arr) => arr.concat(Array(8 - arr.length).fill(0xaa));
    const lines = [];
    if (payload.length <= 7) {
      lines.push(pad([payload.length, ...payload]));
    } else {
      lines.push([0x10 | (payload.length >> 8), payload.length & 0xff, ...payload.slice(0, 6)]);
      let seq = 1;
      for (let i = 6; i < payload.length; i += 7) {
        lines.push(pad([0x20 | (seq++ & 0x0f), ...payload.slice(i, i + 7)]));
      }
    }
    return lines.map((l) => (this.flags.headers ? ecu + sp : '') + l.map(hex).join(sp)).join('\r');
  }

  supportedBitmap(base, list) {
    const b = [0, 0, 0, 0];
    for (const p of list) {
      const i = p - base - 1;
      if (i >= 0 && i < 32) b[i >> 3] |= 0x80 >> (i & 7);
    }
    return b;
  }

  pidBytes(pid, L, freeze) {
    const w = (v) => [(v >> 8) & 0xff, v & 0xff];
    const trim = (v) => [clamp(Math.round(v * 1.28 + 128), 0, 255)];
    const src = freeze || L;
    switch (pid) {
      case 0x01: {
        const n = this.stored.length;
        return [(this.mil ? 0x80 : 0) | n, 0x07, 0xe5, this.scenarioKey === 'evap' ? 0x04 : 0x00];
      }
      case 0x04: return [Math.round((src.load * 255) / 100)];
      case 0x05: return [Math.round(src.coolant + 40)];
      case 0x06: return trim(src.stft1);
      case 0x07: return trim(src.ltft1);
      case 0x08: return trim(src.stft2);
      case 0x09: return trim(src.ltft2);
      case 0x0b: return [Math.round(30 + src.load * 0.7)];
      case 0x0c: return w(Math.round(src.rpm * 4));
      case 0x0d: return [Math.round(src.speed)];
      case 0x0e: return [Math.round((src.timing + 64) * 2)];
      case 0x0f: return [Math.round(this.ambient + 6 + 40)];
      case 0x10: return w(Math.round(src.maf * 100));
      case 0x11: return [Math.round(((14 + src.load * 0.4) * 255) / 100)];
      case 0x14: return [Math.round(src.o2s1 * 200), 0xff];
      case 0x15: return [Math.round(src.o2s2 * 200), 0xff];
      case 0x18: return [Math.round((0.9 - src.o2s1) * 200), 0xff];
      case 0x19: return [Math.round(src.o2s2 * 200), 0xff];
      case 0x1f: return w(Math.round(src.t || 0));
      case 0x21: return w(this.mil ? 212 : 0);
      case 0x2f: return [Math.round((src.fuel * 255) / 100)];
      case 0x30: return [9];
      case 0x31: return w(3400);
      case 0x33: return [100];
      case 0x42: return w(Math.round(src.volts * 1000));
      case 0x46: return [Math.round((freeze ? freeze.ambient : this.ambient) + 40)];
      case 0x4d: return w(this.mil ? 245 : 0);
      case 0x4e: return w(4100);
      default: return null;
    }
  }

  obd(b) {
    const mode = b[0];
    const L = this.live();
    const engineIds = [0x01, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x14, 0x15, 0x18, 0x19, 0x1c, 0x1f, 0x20, 0x21, 0x2e, 0x2f, 0x30, 0x31, 0x33, 0x40, 0x42, 0x46, 0x49, 0x4d, 0x4e];
    const out = [];
    if (mode === 0x01) {
      const pid = b[1];
      if ([0x00, 0x20, 0x40].includes(pid)) {
        out.push(['7E8', [0x41, pid, ...this.supportedBitmap(pid, engineIds)]]);
        if (pid === 0x00) out.push(['7E9', [0x41, 0x00, ...this.supportedBitmap(0, [0x01, 0x05, 0x0c, 0x0d])]]);
        return out;
      }
      if (!engineIds.includes(pid)) return [];
      const d = this.pidBytes(pid, L);
      if (d) out.push(['7E8', [0x41, pid, ...d]]);
      return out;
    }
    if (mode === 0x02) {
      const pid = b[1];
      const code = this.stored[0];
      if (!code) return [];
      if (pid === 0x02) return [['7E8', [0x42, 0x02, 0x00, ...encodeDtc(code)]]];
      const ff = this.freezeFor(code);
      const d = this.pidBytes(pid, L, ff);
      return d ? [['7E8', [0x42, pid, 0x00, ...d]]] : [];
    }
    if (mode === 0x03 || mode === 0x07 || mode === 0x0a) {
      const list = mode === 0x03 ? this.stored : mode === 0x07 ? this.pending : this.permanent;
      const codes = list.flatMap(encodeDtc);
      out.push(['7E8', [mode + 0x40, list.length, ...codes]]);
      out.push(['7E9', [mode + 0x40, 0]]);
      return out;
    }
    if (mode === 0x04) {
      this.stored = [];
      this.pending = [];
      this.mil = false;
      // Permanent codes stay until the car's own test passes. That's how real cars work.
      return [['7E8', [0x44]], ['7E9', [0x44]]];
    }
    if (mode === 0x06) return this.mode6(b[1]);
    if (mode === 0x09 && b[1] === 0x02) {
      const vin = '1N4AA6AP0HC000000';
      return [['7E8', [0x49, 0x02, 0x01, ...[...vin].map((c) => c.charCodeAt(0))]]];
    }
    return [];
  }

  freezeFor(code) {
    if (/^P030/.test(code)) return { speed: 62, coolant: 88, rpm: 1900, load: 41, ambient: 3, fuel: 48, stft1: 3, ltft1: 4, stft2: 1, ltft2: 2, timing: 24, maf: 14, volts: 13.9, t: 900 };
    if (/^P017/.test(code)) return { speed: 0, coolant: 86, rpm: 720, load: 22, ambient: 1, fuel: 55, stft1: 9, ltft1: 17, stft2: 10, ltft2: 16, timing: 12, maf: 3.1, volts: 14.1, t: 700 };
    return { speed: 0, coolant: 20, rpm: 1100, load: 21, ambient: 5, fuel: 62, stft1: 1, ltft1: 4, stft2: 0, ltft2: 2, timing: 10, maf: 4.1, volts: 14.2, t: 95 };
  }

  mode6(mid) {
    const rec = (m, tid, unit, v, min, max) => [m, tid, unit, v >> 8, v & 0xff, min >> 8, min & 0xff, max >> 8, max & 0xff];
    if (mid >= 0xa2 && mid <= 0xa7) {
      const cyl = mid - 0xa1;
      const bad = this.s.misfireCyl === cyl;
      const last = bad ? 48 : cyl === 3 ? 1 : 0;
      const avg = bad ? 31 : 0;
      return [['7E8', [0x46, ...rec(mid, 0x0b, 0x24, avg, 0, 0xffff), ...rec(mid, 0x0c, 0x24, last, 0, 0xffff)]]];
    }
    if (mid === 0x01 || mid === 0x05) {
      // Sensor response tests: value sits comfortably inside its limits.
      return [['7E8', [0x46, ...rec(mid, 0x01, 0x0a, mid === 1 ? 610 : 590, 200, 1000), ...rec(mid, 0x02, 0x0a, mid === 1 ? 420 : 440, 100, 900)]]];
    }
    if (mid >= 0x39 && mid <= 0x3c) {
      // EVAP leak tests: lower is better, must stay under max. The 0.020" test is close to failing with the evap problem.
      const tight = mid === 0x3c && this.scenarioKey === 'evap';
      return [['7E8', [0x46, ...rec(mid, 0x01, 0x01, tight ? 960 : 300, 0, 1000)]]];
    }
    if (mid === 0x21 || mid === 0x22) {
      // Catalyst efficiency test: higher is better, must stay above min.
      return [['7E8', [0x46, ...rec(mid, 0x80, 0x01, mid === 0x21 ? 412 : 398, 180, 0xffff)]]];
    }
    return [];
  }
}
