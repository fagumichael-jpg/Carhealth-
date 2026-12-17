// ELM327 command layer.
// Works with any "transport" that has: connect(), write(text), onData(cb), onDisconnect(cb), disconnect().
// Both the Bluetooth transport and the simulator follow that shape, so everything above this
// file does not know or care whether it's talking to a real car.

const PROMPT = '>';

export class Elm327 {
  constructor(transport, { log = () => {} } = {}) {
    this.t = transport;
    this.log = log;
    this.buf = '';
    this.waiter = null;
    this.queue = Promise.resolve();
    this.gate = Promise.resolve();
    this.protocol = null;
    this.isCan = true;
    this.t.onData((text) => this._onData(text));
  }

  _onData(text) {
    this.buf += text;
    const i = this.buf.indexOf(PROMPT);
    if (i >= 0 && this.waiter) {
      const raw = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      const w = this.waiter;
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(raw);
    }
  }

  // Send one command and wait for the ">" prompt. Commands are queued so they never overlap.
  // While a module other than the engine is being talked to (see exclusive), others wait.
  send(cmd, timeoutMs) {
    return this.gate.then(() => this._send(cmd, timeoutMs));
  }

  // Run fn with the adapter to itself, e.g. to switch to another module's address and back.
  // fn gets { send, request } that skip the wait. Everyone else waits until it's done.
  exclusive(fn) {
    const own = { send: (c, t) => this._send(c, t), request: (h, t) => this._request(h, t) };
    const run = () => fn(own);
    const p = this.gate.then(run, run);
    this.gate = p.then(() => {}, () => {});
    return p;
  }

  _send(cmd, timeoutMs = 4000) {
    const run = () =>
      new Promise((resolve, reject) => {
        this.buf = '';
        const timer = setTimeout(() => {
          this.waiter = null;
          reject(new Error('No answer from the adapter (' + cmd + ')'));
        }, timeoutMs);
        this.waiter = { resolve, timer };
        this.log('> ' + cmd);
        this.t.write(cmd + '\r').catch((e) => {
          clearTimeout(timer);
          this.waiter = null;
          reject(e);
        });
      }).then((raw) => {
        const text = cleanResponse(raw, cmd);
        this.log('< ' + text.replace(/\n/g, ' | '));
        return text;
      });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async init() {
    // ATZ resets; clones sometimes need a moment afterwards.
    await this.send('ATZ', 6000).catch(() => {});
    await sleep(600);
    for (const c of ['ATE0', 'ATL0', 'ATS1', 'ATH1', 'ATAT1', 'ATSP0']) {
      await this.send(c).catch(() => {});
    }
    // First real request makes the adapter search for the car's protocol.
    const first = await this.send('0100', 12000);
    if (/UNABLE TO CONNECT|NO DATA|ERROR/i.test(first) && !/41/.test(first)) {
      throw new Error('The adapter is on, but the car did not answer. Is the key turned on?');
    }
    const dpn = await this.send('ATDPN').catch(() => '');
    const num = (dpn.match(/[0-9A-C]$/i) || ['6'])[0].toUpperCase();
    this.protocol = num;
    // Protocols 6-9 and A-C are CAN. A 2017 Maxima is CAN (protocol 6).
    this.isCan = /[6-9A-C]/.test(num);
    return { protocol: num };
  }

  async voltage() {
    const r = await this.send('ATRV');
    const m = r.match(/(\d+(\.\d+)?)\s*V?/i);
    return m ? parseFloat(m[1]) : null;
  }

  // Send an OBD request (hex string like "0105") and get back the answer from each module.
  // Returns an array of { ecu: '7E8', bytes: [0x41, 0x05, ...] }.
  request(hex, timeoutMs) {
    return this.gate.then(() => this._request(hex, timeoutMs));
  }

  async _request(hex, timeoutMs) {
    const text = await this._send(hex, timeoutMs);
    if (/NO DATA|UNABLE TO CONNECT|CAN ERROR|STOPPED|\?$/i.test(text)) {
      const anyHex = text.split('\n').some((l) => /^[0-9A-F]{3}\s/.test(l));
      if (!anyHex) return [];
    }
    return this.isCan ? parseCan(text) : parseLegacy(text);
  }
}

export function cleanResponse(raw, cmd) {
  return raw
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l !== cmd && !/^SEARCHING/i.test(l) && !/^BUS INIT/i.test(l))
    .join('\n');
}

// CAN with headers on: "7E8 10 14 49 02 01 31 4E 34", "7E8 21 41 ..." (ISO-TP framing)
export function parseCan(text) {
  const frames = new Map();
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    let ecu, data;
    if (/^[0-9A-F]{3}$/i.test(parts[0])) {
      ecu = parts[0].toUpperCase();
      data = parts.slice(1);
    } else if (/^[0-9A-F]{8}$/i.test(parts[0])) {
      ecu = parts[0].toUpperCase();
      data = parts.slice(1);
    } else if (parts.length >= 4 && /^18$/i.test(parts[0])) {
      // 29-bit header printed with spaces: "18 DA F1 10 ..."
      ecu = parts.slice(0, 4).join('').toUpperCase();
      data = parts.slice(4);
    } else continue;
    if (!data.every((b) => /^[0-9A-F]{2}$/i.test(b))) continue;
    if (!frames.has(ecu)) frames.set(ecu, []);
    frames.get(ecu).push(data.map((b) => parseInt(b, 16)));
  }
  const out = [];
  for (const [ecu, list] of frames) {
    let bytes = [];
    let need = 0;
    for (const f of list) {
      const type = f[0] >> 4;
      if (type === 0) {
        const len = f[0] & 0x0f;
        out.push({ ecu, bytes: f.slice(1, 1 + len) });
      } else if (type === 1) {
        need = ((f[0] & 0x0f) << 8) | f[1];
        bytes = f.slice(2);
      } else if (type === 2) {
        bytes = bytes.concat(f.slice(1));
        if (bytes.length >= need) {
          out.push({ ecu, bytes: bytes.slice(0, need) });
          bytes = [];
          need = 0;
        }
      }
    }
    if (need && bytes.length) out.push({ ecu, bytes });
  }
  return out;
}

// Older protocols with headers: "48 6B 10 41 0C 1A F8 C2" (3 header bytes + checksum)
export function parseLegacy(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const b = line.trim().split(/\s+/).filter((x) => /^[0-9A-F]{2}$/i.test(x)).map((x) => parseInt(x, 16));
    if (b.length < 5) continue;
    const ecu = b[2].toString(16).toUpperCase().padStart(2, '0');
    const data = b.slice(3, -1);
    if (!map.has(ecu)) map.set(ecu, []);
    const prev = map.get(ecu);
    // Multi-line answers (like mode 03 with many codes) repeat the service byte; join them.
    if (prev.length && prev[0] === data[0]) map.set(ecu, prev.concat(data.slice(1)));
    else map.set(ecu, prev.concat(data));
  }
  return [...map].map(([ecu, bytes]) => ({ ecu, bytes }));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
