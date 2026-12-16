// Saved history (scans, drive summaries, recorded drives) lives in the phone's IndexedDB.
// Practice data and real-car data are kept in separate databases so they never mix.

const STORES = ['scans', 'drives', 'recordings'];
let dbPromise = null;
let dbName = null;

export function useDatabase(practice) {
  const name = practice ? 'carhealth-practice' : 'carhealth-real';
  if (name !== dbName) {
    dbName = name;
    dbPromise = null;
  }
}

// If the browser blocks IndexedDB (some private modes and previews), keep history in memory instead.
function memoryDb() {
  const data = Object.fromEntries(STORES.map((s) => [s, []]));
  let next = 1;
  const req = (fn) => {
    const r = {};
    setTimeout(() => {
      r.result = fn();
      r.onsuccess && r.onsuccess();
    });
    return r;
  };
  const os = (name) => ({
    add: (o) => req(() => (data[name].push({ ...o, id: next }), next++)),
    put: (o) => req(() => (data[name] = data[name].filter((x) => x.id !== o.id).concat(o), o.id)),
    count: () => req(() => data[name].length),
    clear: () => req(() => (data[name] = [])),
    index: () => ({ getAll: () => req(() => [...data[name]].sort((a, b) => a.at - b.at)) }),
  });
  return { transaction: (name) => ({ objectStore: () => os(name) }) };
}

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(dbName, 1);
    } catch {
      return resolve(memoryDb());
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(memoryDb());
  });
  return dbPromise;
}

const wrap = (req) => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));

export async function add(store, obj) {
  const db = await open();
  const item = { at: Date.now(), ...obj };
  const id = await wrap(db.transaction(store, 'readwrite').objectStore(store).add(item));
  if (store !== 'recordings') backup(store, item);
  return id;
}

// Copy scans and drive summaries to our Cloudflare Worker (real car only), so the history
// survives a phone change and can be seen from another phone. Fails quietly when offline.
function backup(kind, item) {
  const s = settings();
  if (s.practice || !s.workerUrl || !s.appToken) return;
  fetch(s.workerUrl.replace(/\/$/, '') + '/history', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.appToken },
    body: JSON.stringify({ kind, ...item }),
  }).catch(() => {});
}
export async function put(store, obj) {
  const db = await open();
  return wrap(db.transaction(store, 'readwrite').objectStore(store).put(obj));
}
export async function all(store) {
  const db = await open();
  const list = await wrap(db.transaction(store).objectStore(store).index('at').getAll());
  return list;
}
export async function latest(store) {
  const list = await all(store);
  return list[list.length - 1] || null;
}
export async function count(store) {
  const db = await open();
  return wrap(db.transaction(store).objectStore(store).count());
}
export async function clearAll() {
  const db = await open();
  for (const s of STORES) await wrap(db.transaction(s, 'readwrite').objectStore(s).clear());
}

// ---- settings (small, so localStorage is fine) ----
const DEFAULTS = {
  practice: false,
  scenario: 'evap',
  units: 'metric',
  adapterId: null,
  adapterName: null,
  showAllDevices: false,
  workerUrl: '',
  appToken: '',
  alerts: false,
};
export function settings() {
  try {
    if (memSettings) return { ...DEFAULTS, ...memSettings };
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('carhealth-settings') || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
let memSettings = null;
export function saveSettings(patch) {
  const s = { ...settings(), ...patch };
  try {
    localStorage.setItem('carhealth-settings', JSON.stringify(s));
  } catch {
    memSettings = s;
  }
  return s;
}
