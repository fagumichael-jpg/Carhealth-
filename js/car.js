// The connection to the car: picks the real adapter or the practice car, runs full scans,
// and quietly builds a summary of each drive while the app is open.

import { Elm327, sleep } from './obd/elm327.js';
import { Obd } from './obd/obd.js';
import { BleTransport } from './obd/transport-ble.js';
import { SimTransport } from './obd/transport-sim.js';
import * as store from './data/store.js';
import { probe, readCvt, readTires } from './obd/nissan.js';

// Tire pressure layout of the practice car (see transport-sim.js).
const PRACTICE_TIRES = { req: '2105', off: 3, scale: 'kpa1.373' };

const CORE = ['rpm', 'speed', 'coolant', 'ltftB1', 'ltftB2', 'stftB1', 'stftB2', 'maf', 'throttle', 'timing'];

class Car extends EventTarget {
  constructor() {
    super();
    this.state = 'off'; // off | connecting | connected | error
    this.error = null;
    this.live = {};
    this.extraKeys = [];
    this.transport = null;
    this.obd = null;
    this.busy = 0;
    this.drive = null;
    this.recording = null;
    this.log = [];
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
  setState(s, err) {
    this.state = s;
    this.error = err || null;
    this.emit('state', s);
  }
  get practice() {
    return store.settings().practice;
  }
  get sim() {
    return this.transport instanceof SimTransport ? this.transport : null;
  }

  // silent: only reconnect to a remembered adapter, never show the Bluetooth picker or an error.
  async connect({ silent = false } = {}) {
    if (this.state === 'connected') return true;
    if (this.state === 'connecting') return this._connecting;
    this._connecting = this._connect(silent);
    return this._connecting;
  }

  async _connect(silent) {
    const s = store.settings();
    this.setState('connecting');
    try {
      if (s.practice) {
        this.transport = new SimTransport({ scenario: s.scenario });
      } else {
        const t = new BleTransport({ showAll: s.showAllDevices });
        const known = s.adapterId && (await t.findRemembered(s.adapterId).catch(() => false));
        if (!known) {
          if (silent) {
            this.setState('off');
            return false;
          }
          const d = await t.pick();
          t._picked = true;
          store.saveSettings({ adapterId: d.id, adapterName: d.name });
        }
        this.transport = t;
      }
      this.transport.onDisconnect(() => this._lost());
      try {
        await this.transport.connect();
      } catch (e) {
        // A remembered adapter that won't answer: show the Bluetooth list once more.
        if (s.practice || silent || !(this.transport instanceof BleTransport) || this.transport._picked) throw e;
        const t = new BleTransport({ showAll: s.showAllDevices });
        const d = await t.pick();
        t._picked = true;
        store.saveSettings({ adapterId: d.id, adapterName: d.name });
        this.transport = t;
        this.transport.onDisconnect(() => this._lost());
        await this.transport.connect();
      }
      const elm = new Elm327(this.transport, { log: (l) => this._log(l) });
      await elm.init();
      this.obd = new Obd(elm);
      await this.obd.loadSupported();
      this.setState('connected');
      this._keepAwake();
      this._monitor();
      return true;
    } catch (e) {
      const msg = e && e.name === 'NotFoundError' ? 'No adapter was picked.' : (e && e.message) || String(e);
      try {
        this.transport && (await this.transport.disconnect());
      } catch {}
      this.transport = null;
      this.setState(silent ? 'off' : 'error', silent ? null : msg);
      return false;
    }
  }

  _log(line) {
    this.log.push(new Date().toLocaleTimeString() + ' ' + line);
    if (this.log.length > 300) this.log.shift();
  }

  async disconnect() {
    await this._finishDrive();
    this.stopRecording();
    const t = this.transport;
    this.transport = null;
    this.obd = null;
    this.setState('off');
    if (t) await t.disconnect();
  }

  _lost() {
    if (!this.transport) return;
    this._finishDrive();
    this.stopRecording();
    this.transport = null;
    this.obd = null;
    this.setState('error', 'Lost the connection to the adapter.');
  }

  async _keepAwake() {
    try {
      if (navigator.wakeLock) this.wake = await navigator.wakeLock.request('screen');
    } catch {}
    // The screen lock is dropped when the app is hidden; take it back when it's shown again.
    if (!this._wakeHooked) {
      this._wakeHooked = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.state === 'connected') this._keepAwake();
      });
    }
  }

  // ---------- full scan ----------
  async fullScan(onStep = () => {}) {
    if (!(await this.connect())) throw new Error(this.error || 'Could not connect');
    this.busy++;
    try {
      const o = this.obd;
      onStep('Reading trouble codes', 1);
      const stored = await o.readCodes('03');
      const pending = await o.readCodes('07').catch(() => []);
      const permanent = await o.readCodes('0A').catch(() => []);
      onStep('Reading what the engine was doing', 2);
      const status = (await o.read('status').catch(() => null)) || {};
      const freeze = stored.length ? await o.readFreezeFrame().catch(() => null) : null;
      const distMil = await o.read('distMil').catch(() => null);
      const timeMil = await o.read('timeMil').catch(() => null);
      const distClear = await o.read('distClear').catch(() => null);
      onStep('Checking each cylinder for misfires', 3);
      const misfires = await o.readMisfires().catch(() => null);
      onStep('Checking the catalytic converter', 4);
      const catalyst = await o.readCatalyst().catch(() => []);
      const volts = await o.elm.voltage().catch(() => null);
      let vin = store.settings().vin;
      if (!vin) {
        vin = await o.readVin().catch(() => null);
        if (vin) store.saveSettings({ vin });
      }
      onStep('Saving to history', 5);
      const scan = { stored, pending, permanent, mil: !!status.mil, monitors: status.monitors || null, freeze, distMil, timeMil, distClear, misfires, catalyst, volts, vin, practice: this.practice };
      scan.id = await store.add('scans', scan);
      scan.at = Date.now();
      this.emit('scan', scan);
      return scan;
    } finally {
      this.busy--;
    }
  }

  async clearCodes() {
    if (!(await this.connect())) throw new Error(this.error || 'Could not connect');
    const ok = await this.obd.clearCodes();
    await sleep(500);
    return ok;
  }

  // ---------- Nissan modules: CVT and tire pressure ----------
  // Only read once the person has confirmed on the Test screen that the numbers look right.
  get nissan() {
    const s = store.settings();
    return s.practice ? { cvt: true, tires: PRACTICE_TIRES } : { cvt: !!s.cvtOk, tires: s.tireProfile || null };
  }

  async testNissan(onStep = () => {}) {
    if (!(await this.connect())) throw new Error(this.error || 'Could not connect');
    this.busy++;
    try {
      const p = await probe(this.obd.elm, { onStep });
      const v = await this.obd.readMany(['rpm', 'speed', 'coolant']).catch(() => ({}));
      p.live = { rpm: v.rpm ?? null, speed: v.speed ?? null, coolant: v.coolant ?? null };
      store.saveSettings({ [(this.practice ? 'p_' : '') + 'lastProbe']: p });
      return p;
    } finally {
      this.busy--;
    }
  }

  async _readNissan(vals) {
    const n = this.nissan;
    const d = this.drive;
    const now = Date.now();
    const elm = this.obd.elm;
    if (n.cvt && vals.rpm > 400 && now - (this._cvtAt || 0) > 20000) {
      this._cvtAt = now;
      const c = await readCvt(elm).catch(() => null);
      if (c && c.temp != null) {
        this.live.cvtTemp = c.temp;
        if (d) {
          d.cvtMax = Math.max(d.cvtMax ?? -99, c.temp);
          if (vals.speed > 10 && c.temp >= 50) d.cvtTemps.push(c.temp);
          if (c.deg != null) d.cvtDeg = c.deg;
          // Torque converter slip at a steady cruise: engine speed vs. the CVT's input pulley.
          if (vals.speed > 50 && c.primary && vals.rpm) d.cvtSlip.push(Math.max(0, ((vals.rpm - c.primary) / vals.rpm) * 100));
        }
      }
    }
    // Tires: first reading of the drive is the "cold" pressure, the fairest to compare day to day.
    if (n.tires && d && !d.tires && now - (this._tireAt || 0) > 60000) {
      this._tireAt = now;
      const t = await readTires(elm, n.tires).catch(() => null);
      if (t) {
        d.tires = t;
        this.live.tires = t;
      }
    }
  }

  // ---------- background drive monitor ----------
  async _monitor() {
    const myTransport = this.transport;
    const obd = this.obd;
    const alive = () => this.transport === myTransport && this.state === 'connected';
    try {
      // If the engine is off when we connect, watch the battery while it starts.
      const rpm = await obd.read('rpm').catch(() => null);
      if (!rpm) {
        this.emit('cranking', { waiting: true });
        const r = await obd.watchCranking({ onTick: (v) => ((this.live.volts = v), this.emit('live', this.live)) }).catch(() => null);
        if (!alive()) return;
        if (r) this._startDrive({ crankV: r.crankV, restV: r.restV, crankSec: r.crankSec });
        this.emit('cranking', { waiting: false, result: r });
      } else {
        this._startDrive({});
      }
      while (alive()) {
        const keys = [...new Set([...CORE, ...this.extraKeys])];
        const vals = await obd.readMany(keys);
        vals.volts = await obd.elm.voltage().catch(() => null);
        if (!alive()) return;
        vals.at = Date.now();
        vals.cvtTemp = this.live.cvtTemp ?? null;
        vals.tires = this.live.tires ?? null;
        this.live = vals;
        this.emit('live', vals);
        this._track(vals);
        await this._readNissan(vals).catch(() => {});
        if (!alive()) return;
        if (this.recording) this.recording.samples.push(vals);
        // Every 5 minutes once warm, read the car's own self-test results (Mode 6) while the engine runs.
        const d = this.drive;
        if (d && d.warmAt && vals.rpm > 400 && Date.now() - (d.m6At || 0) > 300000) {
          d.m6At = Date.now();
          d.misfires = (await obd.readMisfires().catch(() => null)) || d.misfires || null;
          d.o2 = { ...(d.o2 || {}), ...(await obd.readO2Margins().catch(() => ({}))) };
          d.catalyst = (await obd.readCatalyst().catch(() => null)) || d.catalyst || null;
          const ev = await obd.readEvap().catch(() => null);
          if (ev != null) d.evapRoom = ev;
          if (!alive()) return;
        }
        await sleep(this.extraKeys.length ? 150 : 600);
      }
    } catch (e) {
      this._log('monitor stopped: ' + e.message);
    }
  }

  _startDrive(extra) {
    this.drive = { startAt: Date.now(), samples: 0, idleV: [], driveV: [], warmTemps: [], ltft1: [], ltft2: [], idleRpm: [], idleThr: [], idleMaf: [], idleTiming: [], cvtTemps: [], cvtSlip: [], fuelG: 0, maxTemp: null, startTemp: null, warmAt: null, distanceKm: 0, lastAt: null, offSince: null, ...extra };
  }

  _track(v) {
    const d = this.drive;
    if (!d) {
      if (v.rpm > 400) this._startDrive({});
      return;
    }
    const now = v.at;
    if (d.lastAt && v.speed != null) d.distanceKm += (v.speed * (now - d.lastAt)) / 3600000;
    // Fuel burned, from air flow: gasoline burns at about 14.7 g of air per g of fuel.
    if (d.lastAt && v.maf != null) {
      const trim = 1 + ((v.stftB1 || 0) + (v.ltftB1 || 0)) / 100;
      d.fuelG += ((v.maf / 14.7) * trim * (now - d.lastAt)) / 1000;
    }
    d.lastAt = now;
    d.samples++;
    // A light trace for the trip chart: one point every 10 seconds.
    if (!d.traceAt || now - d.traceAt >= 10000) {
      d.traceAt = now;
      (d.trace ||= []).push({ t: Math.round((now - d.startAt) / 1000), rpm: v.rpm ?? null, speed: v.speed ?? null, coolant: v.coolant ?? null, throttle: v.throttle ?? null });
      if (d.trace.length > 1080) d.trace = d.trace.filter((_, i) => i % 2 === 0);
    }
    if (v.coolant != null) {
      if (d.startTemp == null) d.startTemp = v.coolant;
      d.maxTemp = Math.max(d.maxTemp ?? -99, v.coolant);
      if (d.warmAt == null && v.coolant >= 80) d.warmAt = now;
    }
    const warm = v.coolant != null && v.coolant >= 80;
    if (v.rpm > 400 && v.volts != null && d.warmAt && now - d.warmAt > 30000) {
      if (v.speed < 1) {
        d.idleV.push(v.volts);
        if (v.throttle != null) d.idleThr.push(v.throttle);
      }
      else if (v.speed > 10) d.driveV.push(v.volts);
    }
    if (warm && d.warmAt && now - d.warmAt > 60000) {
      d.warmTemps.push(v.coolant);
      if (v.ltftB1 != null) d.ltft1.push(v.ltftB1);
      if (v.ltftB2 != null) d.ltft2.push(v.ltftB2);
      if (v.speed < 1 && v.rpm > 400) {
        d.idleRpm.push(v.rpm);
        if (v.maf != null) d.idleMaf.push(v.maf);
        if (v.timing != null) d.idleTiming.push(v.timing);
      }
    }
    // Engine off for 10 seconds = drive over.
    if (!v.rpm) {
      d.offSince = d.offSince || now;
      if (v.volts != null) d.offV = v.volts; // battery right after the engine stops
      if (now - d.offSince > 10000) this._finishDrive();
    } else d.offSince = null;
  }

  async _finishDrive() {
    const d = this.drive;
    this.drive = null;
    if (!d) return null;
    const mins = (Date.now() - d.startAt) / 60000;
    if (mins < 2 && d.crankV == null) return null;
    const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
    // Self-test results were read during the drive (the computer may not answer once the key is off).
    const misfires = d.misfires || null;
    const o2 = d.o2 || {};
    const room = (r) => (r && r.max > r.min ? Math.max(0, Math.min(1, Math.min(r.value - r.min, r.max - r.value) / ((r.max - r.min) / 2))) : null);
    const cat = (b) => room((d.catalyst || []).find((c) => c.bank === b));
    // Battery drain while parked: voltage when the car was last turned off vs. before this start.
    const prev = await store.latest('drives').catch(() => null);
    const parkedH = prev ? (d.startAt - prev.at) / 3600000 : 0;
    const parkDrop = prev && prev.offV != null && d.restV != null && parkedH >= 4 ? Math.round((prev.offV - d.restV) * 100) / 100 : null;
    const liters = d.fuelG / 745; // gasoline: about 745 g per litre
    const summary = {
      startAt: d.startAt,
      durationMin: Math.round(mins),
      distanceKm: Math.round(d.distanceKm * 10) / 10,
      crankV: d.crankV ?? null,
      restV: d.restV ?? null,
      idleV: med(d.idleV),
      driveV: med(d.driveV),
      warmupMin: d.startTemp != null && d.startTemp < 40 && d.warmAt ? Math.round(((d.warmAt - d.startAt) / 60000) * 10) / 10 : null,
      runTemp: med(d.warmTemps),
      maxTemp: d.warmAt ? d.maxTemp : null,
      ltftB1: med(d.ltft1),
      ltftB2: med(d.ltft2),
      idleRpm: med(d.idleRpm),
      idleThrottle: med(d.idleThr),
      idleMaf: med(d.idleMaf),
      o2B1: o2.o2B1 ?? null,
      o2B2: o2.o2B2 ?? null,
      crankSec: d.crankSec ?? null,
      offV: d.offV ?? null,
      parkDrop,
      parkedH: parkDrop != null ? Math.round(parkedH) : null,
      idleTiming: med(d.idleTiming),
      evapRoom: d.evapRoom ?? null,
      catB1: cat(1),
      catB2: cat(2),
      fuelL: Math.round(liters * 100) / 100,
      economy: d.distanceKm >= 1 ? Math.round((liters / d.distanceKm) * 1000) / 10 : null,
      misfires,
      misfireTotal: misfires ? misfires.reduce((s, c) => s + (c.last || 0), 0) : null,
      cvtTemp: med(d.cvtTemps),
      cvtMax: d.cvtMax != null && d.cvtMax > -99 ? Math.round(d.cvtMax) : null,
      cvtDeg: d.cvtDeg ?? null,
      cvtSlip: d.cvtSlip.length ? Math.round(med(d.cvtSlip) * 10) / 10 : null,
      tireFL: d.tires ? d.tires.FL : null,
      tireFR: d.tires ? d.tires.FR : null,
      tireRL: d.tires ? d.tires.RL : null,
      tireRR: d.tires ? d.tires.RR : null,
      trace: d.trace || [],
      practice: this.practice,
    };
    await store.add('drives', summary);
    this.emit('drive', summary);
    return summary;
  }

  // ---------- recording (live data screen) ----------
  startRecording() {
    this.recording = { startAt: Date.now(), samples: [] };
  }
  async stopRecording() {
    const r = this.recording;
    this.recording = null;
    if (r && r.samples.length > 3) await store.add('recordings', { startAt: r.startAt, endAt: Date.now(), samples: r.samples });
  }
}

export const car = new Car();
