// Encrypted storage. Everything written or attached is encrypted with one
// random master key (AES-256-GCM) before it reaches IndexedDB. The master key is
// itself stored only in wrapped form: once under a key derived from the PIN, and
// optionally once under a key that Face ID or Touch ID releases (WebAuthn PRF).

const DB = 'everyday-with-a';
const PIN_ROUNDS = 1_000_000;
const BACKUP_ROUNDS = 1_000_000;
const MAGIC = 'EWABACK1';
const enc = new TextEncoder();
const dec = new TextDecoder();
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
export const newId = () => [...rand(16)].map((b) => b.toString(16).padStart(2, '0')).join('');

let dbp;
let key = null; // master key while unlocked

function db() {
  return (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('meta');
      r.result.createObjectStore('records', { keyPath: 'id' });
      r.result.createObjectStore('media', { keyPath: 'id' });
    };
    r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; ok(r.result); };
    r.onerror = () => { dbp = null; no(r.error); };
  }));
}
// Resolves only when the transaction has committed, so "saved" means saved.
// iPadOS can drop the database connection while the app is in the background, so
// a transaction that cannot even start is tried once more on a fresh connection.
async function tx(stores, mode, fn) {
  let t;
  try { t = (await db()).transaction(stores, mode); }
  catch { dbp = null; t = (await db()).transaction(stores, mode); }
  return new Promise((ok, no) => {
    const r = fn(typeof stores === 'string' ? t.objectStore(stores) : t);
    t.oncomplete = () => ok(r && 'result' in r ? r.result : undefined);
    t.onabort = () => no(t.error || new Error('Storage failed'));
  });
}
const metaGet = (k) => tx('meta', 'readonly', (s) => s.get(k));
const metaSet = (k, v) => tx('meta', 'readwrite', (s) => s.put(v, k));

// ---- keys ----
async function pbkdf(secret, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function prfKey(secret, salt) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('everyday master key') }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(k, data, label) {
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(label) }, k, data);
  return { iv, ct };
}
const open = (k, box, label) =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv, additionalData: enc.encode(label) }, k, box.ct);
const useMaster = async (raw) => {
  key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
};
async function wrapWithPin(raw, pin) {
  const salt = rand(16);
  return { salt, rounds: PIN_ROUNDS, ...(await seal(await pbkdf(pin, salt, PIN_ROUNDS), raw, 'pin')) };
}

// ---- lock ----
export const exists = async () => !!(await metaGet('pin'));
export const hasBiometrics = async () => !!(await metaGet('bio'));
export const isOpen = () => !!key;
export function lock() { key = null; }

export async function create(pin) {
  const raw = rand(32);
  await metaSet('pin', await wrapWithPin(raw, pin));
  await useMaster(raw);
}

export async function waitSeconds() {
  const g = await metaGet('guard');
  return g ? Math.max(0, Math.ceil((g.until - Date.now()) / 1000)) : 0;
}
async function masterFromPin(pin) {
  if (await waitSeconds()) throw new Error('wait');
  const box = await metaGet('pin');
  try {
    const raw = await open(await pbkdf(pin, box.salt, box.rounds), box, 'pin');
    await metaSet('guard', { tries: 0, until: 0 });
    return raw;
  } catch {
    const tries = ((await metaGet('guard'))?.tries || 0) + 1;
    const pause = tries < 5 ? 0 : Math.min(900, 30 * 2 ** (tries - 5));
    await metaSet('guard', { tries, until: Date.now() + pause * 1000 });
    throw new Error('wrong');
  }
}
async function masterFromBiometrics() {
  const b = await metaGet('bio');
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: b.credId }],
    extensions: { prf: { eval: { first: b.prfSalt } } },
  } });
  const out = cred.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new Error('no-prf');
  const raw = await open(await prfKey(out, b.salt), b, 'bio');
  await metaSet('guard', { tries: 0, until: 0 });
  return raw;
}
export const unlockWithPin = async (pin) => useMaster(await masterFromPin(pin));
export const unlockWithBiometrics = async () => useMaster(await masterFromBiometrics());

// Proof is { pin } or { biometrics: true }.
const proveMaster = (proof) => (proof.pin ? masterFromPin(proof.pin) : masterFromBiometrics());
export async function checkPin(pin) { await masterFromPin(pin); }
export async function changePin(proof, pin) {
  await metaSet('pin', await wrapWithPin(await proveMaster(proof), pin));
}
export async function biometricsAvailable() {
  try { return !!(await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable()); }
  catch { return false; }
}
export async function enableBiometrics(pin) {
  const raw = await masterFromPin(pin);
  const prfSalt = rand(32);
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rand(32), timeout: 60000,
    rp: { name: 'Everyday with A' },
    user: { id: rand(16), name: 'Everyday with A', displayName: 'Everyday with A' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    extensions: { prf: { eval: { first: prfSalt } } },
  } });
  let out = cred.getClientExtensionResults().prf?.results?.first;
  if (!out) { // some versions only release the secret on sign-in
    const again = await navigator.credentials.get({ publicKey: {
      challenge: rand(32), userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: cred.rawId }],
      extensions: { prf: { eval: { first: prfSalt } } },
    } });
    out = again.getClientExtensionResults().prf?.results?.first;
  }
  if (!out) throw new Error('no-prf');
  const salt = rand(16);
  await metaSet('bio', { credId: cred.rawId, prfSalt, salt, ...(await seal(await prfKey(out, salt), raw, 'bio')) });
}
export const disableBiometrics = () => tx('meta', 'readwrite', (s) => s.delete('bio'));

export async function eraseAll() {
  lock();
  const all = ['meta', 'records', 'media'];
  await tx(all, 'readwrite', (t) => { all.forEach((s) => t.objectStore(s).clear()); });
}

// ---- preferences (nothing private, so readable while locked) ----
export const prefs = async () => ({ theme: 'auto', sunday: false, autolock: 60, lastBackup: 0, ...(await metaGet('prefs')) });
export const savePrefs = (p) => metaSet('prefs', p);

// ---- records ----
export async function saveRecord(item) {
  const box = await seal(key, enc.encode(JSON.stringify(item)), 'r:' + item.id);
  await tx('records', 'readwrite', (s) => s.put({ id: item.id, ...box }));
}
export async function loadRecords() {
  const rows = await tx('records', 'readonly', (s) => s.getAll());
  const good = []; let bad = 0;
  for (const r of rows) {
    try { good.push(JSON.parse(dec.decode(await open(key, r, 'r:' + r.id)))); } catch { bad++; }
  }
  return { items: good, bad };
}
export const mediaIds = (item) => [...item.photos.flatMap((p) => [p.id, p.id + '-t']), ...item.files.flatMap((f) => (f.thumb ? [f.id, f.id + '-t'] : [f.id]))];
export async function deleteItem(item) {
  await tx(['records', 'media'], 'readwrite', (t) => {
    t.objectStore('records').delete(item.id);
    for (const id of mediaIds(item)) t.objectStore('media').delete(id);
  });
}

// ---- photos and attachments ----
export async function putMedia(id, blob) {
  const box = await seal(key, await blob.arrayBuffer(), 'm:' + id);
  await tx('media', 'readwrite', (s) => s.put({ id, at: Date.now(), ...box }));
}
export async function getMedia(id, type) {
  const row = await tx('media', 'readonly', (s) => s.get(id));
  if (!row) throw new Error('missing');
  return new Blob([await open(key, row, 'm:' + id)], { type });
}
export const deleteMedia = (ids) => tx('media', 'readwrite', (s) => { ids.forEach((i) => s.delete(i)); });
// Clears leftovers from a save that was cut off. Anything under a day old is left alone.
export async function sweepMedia(used) {
  const keys = await tx('media', 'readonly', (s) => s.getAllKeys());
  for (const id of keys.filter((k) => !used.has(k))) {
    const row = await tx('media', 'readonly', (s) => s.get(id));
    if (row && Date.now() - row.at > 864e5) await deleteMedia([id]);
  }
}

// ---- backup ----
// Header: magic, 16-byte salt, 4-byte rounds. Then frames: 4-byte length, 12-byte iv, ciphertext.
// Each frame is bound to its position and the last one says how many there were,
// so a cut-off or reordered file is refused instead of half restored in silence.
function u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; }

export async function makeBackup(items, password, progress = () => {}) {
  const salt = rand(16);
  const k = await pbkdf(password, salt, BACKUP_ROUNDS);
  const parts = [enc.encode(MAGIC), salt, u32(BACKUP_ROUNDS)];
  let n = 0;
  const frame = async (head, body) => {
    const hb = enc.encode(JSON.stringify(head));
    const plain = new Uint8Array(4 + hb.length + (body ? body.byteLength : 0));
    plain.set(u32(hb.length)); plain.set(hb, 4);
    if (body) plain.set(new Uint8Array(body), 4 + hb.length);
    const box = await seal(k, plain, 'f:' + n++);
    // A Blob per frame lets the browser move finished pieces out of memory.
    parts.push(new Blob([u32(box.ct.byteLength), box.iv, box.ct]));
  };
  await frame({ t: 'info', app: 'everyday-with-a', made: new Date().toISOString(), items: items.length });
  let done = 0, missing = 0;
  for (const item of items) {
    for (const id of mediaIds(item)) {
      let body;
      try { body = await (await getMedia(id)).arrayBuffer(); }
      catch { missing++; continue; } // one unreadable photo must not block every backup
      await frame({ t: 'media', id }, body);
    }
    await frame({ t: 'item', item });
    progress(++done, items.length);
  }
  await frame({ t: 'end', frames: n });
  return { blob: new Blob(parts, { type: 'application/octet-stream' }), missing };
}

export async function restoreBackup(file, password, current, progress = () => {}) {
  const head = new Uint8Array(await file.slice(0, 28).arrayBuffer());
  if (head.length < 28 || dec.decode(head.slice(0, 8)) !== MAGIC) throw new Error('not-backup');
  const rounds = new DataView(head.buffer).getUint32(24);
  if (rounds < 100000 || rounds > 10_000_000) throw new Error('not-backup');
  const k = await pbkdf(password, head.slice(8, 24), rounds);
  const walk = async (visit) => {
    let pos = 28, n = 0, ended = false;
    while (pos < file.size) {
      const fh = new Uint8Array(await file.slice(pos, pos + 16).arrayBuffer());
      if (fh.length < 16) throw new Error('damaged');
      const len = new DataView(fh.buffer).getUint32(0);
      const ct = await file.slice(pos + 16, pos + 16 + len).arrayBuffer();
      let plain;
      try { plain = await open(k, { iv: fh.slice(4, 16), ct }, 'f:' + n); }
      catch { throw new Error(n === 0 ? 'password' : 'damaged'); }
      const hl = new DataView(plain).getUint32(0);
      const meta = JSON.parse(dec.decode(new Uint8Array(plain, 4, hl)));
      if (meta.t === 'end') { if (meta.frames !== n) throw new Error('damaged'); ended = true; }
      await visit(meta, plain.slice(4 + hl));
      pos += 16 + len; n++;
      progress(Math.min(pos, file.size), file.size);
    }
    if (!ended) throw new Error('damaged');
  };
  await walk(async () => {}); // check the whole file before changing anything
  let added = 0, kept = 0, held = new Map();
  const store = async (id, buf) => putMedia(id, new Blob([buf]));
  await walk(async (m, body) => {
    if (m.t === 'media') { held.set(m.id, body); return; }
    if (m.t !== 'item') return;
    const mine = current.get(m.item.id);
    if (mine && mine.updated >= m.item.updated) kept++;
    else {
      for (const [id, buf] of held) await store(id, buf);
      await saveRecord(m.item);
      added++;
    }
    held = new Map();
  });
  return { added, kept };
}

export async function askToPersist() {
  try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch { return false; }
}
export async function usage() {
  try { return (await navigator.storage.estimate()).usage || 0; } catch { return 0; }
}
