// Bluetooth LE transport for ELM327-style adapters (Veepeak OBDCheck BLE/BLE+, Vgate iCar Pro BLE,
// OBDLink CX and most "BLE 4.0" clones). Works in Chrome on Android and in Bluefy on iPhone.
//
// Adapters use different BLE "services", so we ask for all the common ones and then pick
// whichever characteristic can notify (adapter -> phone) and whichever can be written (phone -> adapter).

const uuid16 = (n) => `0000${n}-0000-1000-8000-00805f9b34fb`;

export const KNOWN_SERVICES = [
  uuid16('fff0'), // Veepeak and many clones
  uuid16('ffe0'), // HM-10 style clones
  uuid16('18f0'), // Vgate iCar Pro BLE, some OBDLink models
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Vgate vLinker / some iOS-compatible adapters
  uuid16('fee7'),
  uuid16('beef'),
];

const NAME_PREFIXES = ['OBD', 'Obd', 'obd', 'VEEPEAK', 'Veepeak', 'IOS-Vlink', 'Vlink', 'vLinker', 'V-LINK', 'Vgate', 'iCar', 'OBDLink', 'ELM', 'Android-Vlink'];

export const bleSupported = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

export class BleTransport {
  constructor({ showAll = false } = {}) {
    this.showAll = showAll;
    this.device = null;
    this.rx = null;
    this.tx = null;
    this.dataCb = () => {};
    this.discCb = () => {};
    this.decoder = new TextDecoder();
    this.encoder = new TextEncoder();
    this.name = '';
  }

  onData(cb) {
    this.dataCb = cb;
  }
  onDisconnect(cb) {
    this.discCb = cb;
  }

  // Must be called from a button tap (browsers require that for the Bluetooth picker).
  async pick() {
    if (!bleSupported()) throw new Error('This browser has no Bluetooth. Use Chrome on Android, or Bluefy on iPhone.');
    const opts = this.showAll
      ? { acceptAllDevices: true, optionalServices: KNOWN_SERVICES }
      : {
          filters: [...KNOWN_SERVICES.map((s) => ({ services: [s] })), ...NAME_PREFIXES.map((namePrefix) => ({ namePrefix }))],
          optionalServices: KNOWN_SERVICES,
        };
    this.device = await navigator.bluetooth.requestDevice(opts);
    this.name = this.device.name || 'Adapter';
    return { id: this.device.id, name: this.name };
  }

  // Reconnect to an adapter picked before, without showing the picker (Chrome only, where allowed).
  async findRemembered(id) {
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return false;
    const list = await navigator.bluetooth.getDevices();
    const d = list.find((x) => x.id === id);
    if (!d) return false;
    this.device = d;
    this.name = d.name || 'Adapter';
    return true;
  }

  async connect() {
    if (!this.device) await this.pick();
    this.device.addEventListener('gattserverdisconnected', () => this.discCb());
    const server = await this.device.gatt.connect();
    let services = [];
    try {
      services = await server.getPrimaryServices();
    } catch {
      for (const s of KNOWN_SERVICES) {
        try {
          services.push(await server.getPrimaryService(s));
        } catch {}
      }
    }
    for (const svc of services) {
      let chars = [];
      try {
        chars = await svc.getCharacteristics();
      } catch {
        continue;
      }
      const rx = chars.find((c) => c.properties.notify || c.properties.indicate);
      const tx = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (rx && tx) {
        this.rx = rx;
        this.tx = tx;
        break;
      }
    }
    if (!this.rx) throw new Error("Connected, but this adapter's Bluetooth layout is unknown. Tell Claude its name: " + this.name);
    this.rx.addEventListener('characteristicvaluechanged', (e) => {
      this.dataCb(this.decoder.decode(e.target.value));
    });
    await this.rx.startNotifications();
    return true;
  }

  async write(text) {
    const bytes = this.encoder.encode(text);
    // Send in 20-byte pieces: the safe size for every BLE adapter.
    for (let i = 0; i < bytes.length; i += 20) {
      const chunk = bytes.slice(i, i + 20);
      if (this.tx.properties.writeWithoutResponse && this.tx.writeValueWithoutResponse) {
        await this.tx.writeValueWithoutResponse(chunk);
      } else if (this.tx.writeValueWithResponse) {
        await this.tx.writeValueWithResponse(chunk);
      } else {
        await this.tx.writeValue(chunk);
      }
    }
  }

  async disconnect() {
    try {
      if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
    } catch {}
  }
}
