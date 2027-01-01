import * as vault from './vault.js';
import { makePdf } from './pdf.js';
import { firstPage, showPages } from './pdfview.js';
import { layoutOf, textOf, tidy, text, insert, move } from './layout.js';
import {
  h, icon, COLORS, hex, today, nowTime, addDays, parse, iso, weekday, dayColor, weekStart, fmt,
  longDate, shortDate, mediumDate, clock, countdown, bytes, plural,
} from './util.js';

const $ = (s) => document.querySelector(s);
const root = $('#root'), dialog = $('#dialog'), viewer = $('#viewer'), coverEl = $('#cover');
const wide = matchMedia('(min-width: 1000px)');
const isApple = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

let prefs;
let items = new Map();
let ui; // which screen, week, month, day and item are showing
let els; // the main panes, present while unlocked
const thumbs = new Map();

const freshUi = () => ({ view: 'week', day: today(), week: null, month: today().slice(0, 7), detail: null, editing: null, query: '' });
const list = (kind) => [...items.values()].filter((i) => i.kind === kind);
const byTime = (a, b) => (a.date + a.time + a.created).localeCompare(b.date + b.time + b.created);
const onDay = (d) => [...items.values()].filter((i) => i.date === d).sort((a, b) => (a.kind === b.kind ? byTime(a, b) : a.kind === 'event' ? -1 : 1));
const titleOf = (i) => i.title || 'Untitled countdown';
const isBlank = (i) => !i.title.trim() && !i.body.trim() && !i.photos.length && !i.files.length && !i.tags.length;

let toastTimer;
function toast(text, ms = 3500) {
  const t = $('#toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
const problem = (e) => (e?.name === 'QuotaExceededError' ? 'This iPad is out of storage space, so that was not saved.' : 'Something went wrong, so that was not saved.');

// ---- saving ----
let pending = null, saveTimer, chain = Promise.resolve();
function touch(item) {
  item.updated = Date.now();
  pending = item;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 350);
}
function flush() {
  clearTimeout(saveTimer);
  const item = pending;
  pending = null;
  if (item && !isBlank(item)) {
    items.set(item.id, item);
    chain = chain.then(() => vault.saveRecord(item)).then(() => { if (els) renderList(); }, (e) => {
      if (!pending) pending = item; // keep it queued, so the next change or exit tries again
      toast(problem(e), 8000);
    });
  }
  return chain;
}

// ---- locking ----
let outside = 0; // when a photo picker, share sheet or Face ID prompt opened
let hiddenAt = 0, lastTouch = Date.now();
async function lockNow() {
  if (!vault.isOpen()) return;
  await closeEditor();
  if (pending) { toast('Your last change could not be saved, so the journal stayed open.', 9000); return; }
  vault.lock();
  for (const u of thumbs.values()) u.then((x) => URL.revokeObjectURL(x), () => {});
  thumbs.clear(); dropFulls(); items = new Map(); els = null; ui = null;
  if (dialog.open) dialog.close();
  if (viewer.open) viewer.close();
  // Nothing readable may stay on the page behind the lock.
  dialog.replaceChildren(); viewer.replaceChildren(); root.replaceChildren();
  showLock();
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    if (!vault.isOpen()) return;
    coverEl.hidden = false; // keeps the journal out of the app switcher picture
    flush();
    if (prefs.autolock === 0 && !outside) await lockNow();
  } else {
    const away = (Date.now() - hiddenAt) / 1000;
    const limit = outside ? Math.max(600, prefs.autolock) : prefs.autolock;
    if (vault.isOpen() && away >= limit) await lockNow();
    coverEl.hidden = true;
  }
});
window.addEventListener('pagehide', flush);
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { lastTouch = Date.now(); }, { capture: true, passive: true });
setInterval(() => {
  if (vault.isOpen() && !outside && !working && !document.hidden && Date.now() - lastTouch > Math.max(300, prefs.autolock) * 1000) lockNow();
}, 10000);
async function away(fn) { outside = Date.now(); try { return await fn(); } finally { outside = 0; } }

// ---- PIN pad ----
function pinPad({ title, note, submit, extras = [] }) {
  let pin = '', busy = false;
  const dots = h('div', { class: 'pin-dots', role: 'img' }, COLORS.slice(0, 6).map((c) => h('i', { vars: { '--c': c[2] } })));
  const heading = h('h1', { class: 'pin-title' }, title);
  const msg = h('p', { class: 'pin-note', role: 'status' }, note);
  const show = () => {
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < pin.length));
    dots.setAttribute('aria-label', `${pin.length} of 6 digits entered`);
  };
  async function press(d) {
    if (busy) return;
    if (d === 'del') pin = pin.slice(0, -1);
    else if (pin.length < 6) pin += d;
    show();
    if (pin.length < 6) return;
    busy = true; el.classList.add('busy');
    try {
      const next = await submit(pin);
      if (next) { heading.textContent = next.title; msg.textContent = next.note || ''; }
    } catch (e) {
      msg.textContent = e.message;
      dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
    }
    pin = ''; busy = false; el.classList.remove('busy'); show();
  }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((d) => (d === '' ? h('span') :
    h('button', { type: 'button', class: 'pin-key', 'aria-label': d === 'del' ? 'Delete' : d, onclick: () => press(d) }, d === 'del' ? icon('back') : d)));
  const el = h('div', { class: 'pin' }, heading, dots, msg, h('div', { class: 'pin-keys' }, keys), extras);
  const onKey = (e) => {
    if (!el.isConnected) { removeEventListener('keydown', onKey); return; }
    if (e.target.matches?.('input')) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
  };
  addEventListener('keydown', onKey);
  show();
  return el;
}
const waitText = (s) => `Too many tries. Wait ${s < 60 ? plural(s, 'second') : plural(Math.ceil(s / 60), 'minute')} and try again.`;
async function pinError(e) {
  if (e.message === 'wrong' || e.message === 'wait') {
    const s = await vault.waitSeconds();
    return new Error(s ? waitText(s) : 'That PIN is not right. Try again.');
  }
  return new Error('The journal could not be opened. Close the app and try again.');
}
const gate = (...kids) => root.replaceChildren(h('main', { class: 'gate' }, h('img', { class: 'gate-mark', src: 'icons/script-a-512.png', alt: 'Everyday with A' }), kids));

function chooseNewPin(done) {
  let first = null;
  return pinPad({
    title: 'Choose a 6-digit PIN',
    note: 'If you forget it, nobody can recover your journal.',
    submit: async (pin) => {
      if (!first) {
        if (/^(\d)\1+$/.test(pin) || '0123456789 9876543210'.includes(pin)) throw new Error('That one is too easy to guess. Pick another.');
        first = pin;
        return { title: 'Enter it once more', note: 'To make sure it is what you meant.' };
      }
      if (pin !== first) { first = null; throw new Error('Those did not match. Enter a new PIN.'); }
      await done(pin);
    },
  });
}

function showWelcome() {
  if (isApple && !installed) {
    gate(h('div', { class: 'install' },
      h('h1', {}, 'Add it to your Home Screen first'),
      h('p', {}, 'The Home Screen app keeps its own journal, separate from this browser page. Start there so nothing is left behind here.'),
      h('ol', {},
        h('li', {}, 'Tap the Share button ', icon('share'), ' in Safari.'),
        h('li', {}, 'Choose Add to Home Screen, then Add.'),
        h('li', {}, 'Open Everyday with A from its new icon.')),
      h('button', { class: 'quiet', onclick: setup }, 'Use it in this browser instead')));
  } else setup();
}
function setup() {
  gate(chooseNewPin(async (pin) => {
    await vault.create(pin);
    vault.askToPersist();
    await enter();
    if (await vault.biometricsAvailable()) offerBiometrics(pin);
  }));
}
async function showLock() {
  const [bio, wait] = [await vault.hasBiometrics(), await vault.waitSeconds()];
  const useBio = async () => {
    try { await away(vault.unlockWithBiometrics); await enter(); }
    catch { const n = $('.pin-note'); if (n) n.textContent = 'That did not go through. Try again or use your PIN.'; }
  };
  gate(pinPad({
    title: 'Enter your PIN',
    note: wait ? waitText(wait) : '',
    submit: async (pin) => {
      try { await vault.unlockWithPin(pin); } catch (e) { throw await pinError(e); }
      await enter();
    },
    extras: [
      bio && h('button', { class: 'primary', onclick: useBio }, icon('finger'), 'Use Face ID or Touch ID'),
      h('button', { class: 'quiet', onclick: () => forgot(bio) }, 'Forgot PIN?'),
    ],
  }));
}
async function forgot(bio) {
  const ok = await confirmBox({
    title: 'Forgot your PIN?',
    text: bio
      ? 'Unlock with Face ID or Touch ID, then choose a new PIN in Settings. If that does not work either, the only way forward is to erase this journal and restore a backup.'
      : 'The PIN is the only key to this journal, so it cannot be reset. You can erase the journal and start again, then restore a backup if you saved one.',
    yes: 'Erase journal', danger: true, typed: 'ERASE',
  });
  if (ok) { await vault.eraseAll(); location.reload(); }
}

// Brings items from an earlier version, or an older backup, up to date.
// Entries used to have a title. It becomes the first line, so nothing typed is lost.
async function adopt(rows) {
  for (const r of rows) {
    r.tags ||= [];
    if (r.kind !== 'entry' || !r.title) continue;
    r.body = r.body.trim() ? `${r.title}\n\n${r.body}` : r.title;
    r.title = '';
    await vault.saveRecord(r);
  }
  items = new Map(rows.map((r) => [r.id, r]));
}

async function enter() {
  const { items: rows, bad } = await vault.loadRecords();
  await adopt(rows);
  ui = freshUi(); lastTouch = Date.now();
  buildShell();
  render();
  if (bad) toast(`${plural(bad, 'item')} could not be read.`, 8000);
  vault.sweepMedia(new Set(rows.flatMap(vault.mediaIds))).catch(() => {});
}

// ---- dialogs ----
function modal(build) {
  return new Promise((resolve) => {
    const done = (v) => { dialog.onclose = null; dialog.close(); dialog.replaceChildren(); resolve(v); };
    // The close event arrives late, so ignore one that belongs to the dialog before this.
    dialog.onclose = () => { if (!dialog.open) resolve(null); };
    dialog.replaceChildren(...[build(done)].flat());
    if (!dialog.open) dialog.showModal();
  });
}
const confirmBox = ({ title, text, yes, danger, typed }) => modal((done) => {
  const go = h('button', { class: danger ? 'danger' : 'primary', disabled: !!typed, onclick: () => done(true) }, yes);
  return [h('h2', {}, title), h('p', {}, text),
    typed && h('label', { class: 'field' }, `Type ${typed} to confirm`, h('input', { type: 'text', autocapitalize: 'characters', autocomplete: 'off', oninput: (e) => { go.disabled = e.target.value.trim().toUpperCase() !== typed; } })),
    h('div', { class: 'row end' }, h('button', { class: 'plain', onclick: () => done(false) }, 'Cancel'), go)].filter(Boolean);
});
const askPin = (title) => modal((done) => pinPad({
  title,
  submit: async (pin) => { try { await vault.checkPin(pin); } catch (e) { throw await pinError(e); } done(pin); },
  extras: [h('button', { class: 'quiet', onclick: () => done(null) }, 'Cancel')],
}));
let working = false;
async function withProgress(title, fn) {
  const bar = h('progress', { max: 1, value: 0 });
  dialog.replaceChildren(h('h2', {}, title), bar);
  dialog.oncancel = (e) => e.preventDefault();
  dialog.onclose = null;
  if (!dialog.open) dialog.showModal();
  working = true;
  try { return await fn((a, b) => { bar.max = b || 1; bar.value = a; }); }
  finally { working = false; dialog.oncancel = null; lastTouch = Date.now(); }
}
// The share sheet needs a fresh tap, so finished files wait behind a button.
const handOver = (blob, name, title, text) => modal((done) => {
  const file = new File([blob], name, { type: blob.type });
  const canShare = isApple && navigator.canShare?.({ files: [file] });
  return [h('h2', {}, title), h('p', {}, text), h('div', { class: 'row end' },
    h('button', { class: 'plain', onclick: () => done(false) }, 'Close'),
    h('button', { class: 'primary', onclick: async () => {
      if (canShare) {
        try { await away(() => navigator.share({ files: [file] })); done(true); }
        catch (e) { if (e.name !== 'AbortError') toast('The share sheet did not open. Try again.'); }
      } else {
        const url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        done(true);
      }
    } }, icon('share'), 'Save or share'))];
});

async function offerBiometrics(pin) {
  const ok = await modal((done) => [h('h2', {}, 'Unlock with Face ID or Touch ID?'),
    h('p', {}, 'Your iPad will ask to save a passkey for Everyday with A. Your PIN keeps working too.'),
    h('div', { class: 'row end' }, h('button', { class: 'plain', onclick: () => done(false) }, 'Not now'),
      h('button', { class: 'primary', onclick: () => done(true) }, icon('finger'), 'Turn on'))]);
  if (ok) await turnOnBiometrics(pin);
}
async function turnOnBiometrics(pin) {
  try {
    await away(() => vault.enableBiometrics(pin));
    toast('Face ID or Touch ID is on.');
  } catch (e) {
    toast(e.message === 'no-prf' ? 'This iPadOS version cannot protect the journal that way. Update iPadOS and try again.' : 'That was not turned on. You can try again in Settings.', 6000);
  }
  if (ui?.view === 'settings') renderList();
}

// ---- shell ----
const TABS = [['week', 'Week'], ['month', 'Month'], ['countdowns', 'Countdowns', 'hourglass'], ['settings', 'Settings']];
function buildShell() {
  const listPane = h('section', { class: 'list' });
  const detail = h('section', { class: 'detail' });
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Main' }, TABS.map(([id, label, ic]) =>
    h('button', { 'data-tab': id, onclick: () => go(id) }, icon(ic || id), h('span', {}, label))));
  const plus = h('button', { class: 'plus', onclick: () => create(ui.view === 'countdowns' ? 'event' : 'entry') }, icon('plus'));
  const shell = h('div', { class: 'shell' }, listPane, detail, h('div', { class: 'dock' }, tabs, plus));
  root.replaceChildren(shell);
  els = { shell, list: listPane, detail, tabs, plus };
}
wide.addEventListener('change', () => { if (els) render(); });

async function go(view) {
  await closeEditor();
  if (!els) return;
  ui.view = view; ui.detail = null; ui.query = ''; ui.tag = null;
  els.list.scrollTop = 0;
  render();
}
async function openDay(d) {
  await closeEditor();
  ui.day = d; ui.detail = 'day';
  render();
}
async function openItem(id) {
  if (ui.editing === id) return;
  await closeEditor();
  ui.editing = id; ui.detail = 'edit';
  render();
}
async function create(kind) {
  await closeEditor();
  const useDay = ui.view === 'month' || ui.detail === 'day' || (wide.matches && ui.view === 'week');
  const date = kind === 'event' ? addDays(today(), 7) : useDay ? ui.day : today();
  const now = Date.now();
  draft = { id: vault.newId(), kind, date, time: kind === 'entry' ? nowTime() : '', title: '', body: '', color: kind === 'event' ? 'pink' : dayColor(date), tags: [], photos: [], files: [], created: now, updated: now };
  if (kind === 'entry') ui.day = date;
  ui.editing = draft.id; ui.detail = 'edit';
  render();
  els.detail.scrollTop = 0;
  els.detail.querySelector(kind === 'event' ? '.title-input' : '.body-input')?.focus();
}
let draft = null; // a new item that has not been saved yet
const current = () => items.get(ui.editing) || (draft?.id === ui.editing ? draft : null);

// Leaves the editor, saving what is there and dropping an item left empty.
async function closeEditor() {
  if (!ui?.editing) { await flush(); return; }
  const item = current();
  const id = ui.editing;
  await flush();
  if (!ui || ui.editing !== id) return;
  ui.editing = null; draft = null; dropFulls();
  if (item && isBlank(item) && items.has(id)) {
    items.delete(id);
    await vault.deleteItem(item).catch(() => {});
  }
}
async function back() {
  const item = current();
  await closeEditor();
  if (!els) return;
  if (item?.kind === 'entry' && ui.view === 'week') { ui.day = item.date; ui.detail = 'day'; } else ui.detail = null;
  if (item?.kind === 'entry') ui.day = item.date;
  render();
}

function render() {
  for (const b of els.tabs.children) b.toggleAttribute('data-on', b.dataset.tab === ui.view);
  for (const b of els.tabs.children) b.setAttribute('aria-current', b.dataset.tab === ui.view ? 'page' : 'false');
  els.plus.setAttribute('aria-label', ui.view === 'countdowns' ? 'New countdown' : 'New entry');
  els.shell.dataset.view = ui.view;
  els.shell.classList.toggle('open', !!ui.detail);
  renderList();
  renderDetail();
}
const VIEWS = { week: weekView, month: monthView, countdowns: countdownView, settings: settingsView, search: searchView };
function renderList() {
  const top = els.list.scrollTop;
  els.list.replaceChildren(...[VIEWS[ui.view]()].flat(3).filter(Boolean));
  els.list.scrollTop = top;
}
function renderDetail() {
  const d = els.detail;
  if (ui.detail === 'edit' && current()) { d.replaceChildren(...editor(current())); fitText(); d.scrollTop = 0; return; }
  if (ui.view === 'countdowns') {
    d.replaceChildren(h('div', { class: 'nothing' }, icon('hourglass'), h('p', {}, list('event').length ? 'Pick a countdown to see its notes and pictures.' : 'Your countdown notes and pictures will show here.')));
  } else d.replaceChildren(...dayView(ui.day, ui.detail === 'day' && !wide.matches));
}

// ---- shared pieces ----
const topBar = (title, ...right) => h('header', { class: 'top' }, h('h1', {}, title), h('div', { class: 'row' }, right,
  h('button', { class: 'round', 'aria-label': 'Search', onclick: () => go('search') }, icon('search')),
  h('button', { class: 'round', 'aria-label': 'Lock journal', onclick: lockNow }, icon('lock'))));

function stepper(label, onPrev, onNext, onToday) {
  return h('div', { class: 'stepper' }, h('h2', {}, label),
    h('button', { class: 'round', 'aria-label': 'Previous', onclick: onPrev }, icon('left')),
    h('button', { class: 'round', 'aria-label': 'Next', onclick: onNext }, icon('right')),
    h('button', { class: 'pill', onclick: onToday }, 'Today'));
}
const fulls = new Map(); // full-size pictures, kept only while an entry is open
function dropFulls() {
  for (const u of fulls.values()) u.then((x) => URL.revokeObjectURL(x), () => {});
  fulls.clear();
}
function picture(p, cls = '', large = false) {
  const img = h('img', { class: cls, alt: '', width: p.w, height: p.h, decoding: 'async' });
  if (large) {
    if (!fulls.has(p.id)) fulls.set(p.id, vault.getMedia(p.id, p.type).then((b) => URL.createObjectURL(b)));
    fulls.get(p.id).then((u) => { img.src = u; }, () => { fulls.delete(p.id); img.classList.add('broken'); });
    return img;
  }
  if (!thumbs.has(p.id)) thumbs.set(p.id, vault.getMedia(p.id + '-t', 'image/jpeg').then((b) => URL.createObjectURL(b)));
  thumbs.get(p.id).then((u) => { img.src = u; }, () => { thumbs.delete(p.id); img.classList.add('broken'); });
  return img;
}
function itemCard(i) {
  const c = i.kind === 'event' ? countdown(i.date) : null;
  return h('button', { class: 'item', vars: { '--c': hex(i.color) }, onclick: () => openItem(i.id) },
    h('span', { class: 'tag' }, c ? `${c.big} ${c.small}`.trim() : clock(i.time) || 'Any time'),
    c && h('strong', {}, titleOf(i)),
    i.body && h('span', { class: 'excerpt' }, i.body),
    i.tags.length > 0 && h('span', { class: 'meta tags' }, i.tags.map((t) => h('span', {}, '#' + t))),
    !!i.photos.length && h('span', { class: 'strip' }, i.photos.slice(0, 4).map((p) => picture(p)), i.photos.length > 4 && h('em', {}, `+${i.photos.length - 4}`)),
    !!i.files.length && h('span', { class: 'meta' }, icon('clip'), plural(i.files.length, 'attachment')));
}

// ---- week ----
function nextEvent() { return list('event').filter((e) => e.date >= today()).sort(byTime)[0]; }
function weekView() {
  const start = (ui.week ||= weekStart(today(), prefs.sunday));
  const diff = Math.round((parse(start) - parse(weekStart(today(), prefs.sunday))) / 6048e5);
  const name = diff === 0 ? 'This week' : diff === 1 ? 'Next week' : diff === -1 ? 'Last week' : 'Week';
  const end = addDays(start, 6);
  const next = nextEvent();
  const move = async (n) => { ui.week = addDays(start, n); await keepDay(addDays(ui.day, n)); };
  const c = next && countdown(next.date);
  const stale = items.size >= 5 && Date.now() - prefs.lastBackup > 30 * 864e5;
  return [
    topBar(name),
    next && h('button', { class: 'banner', vars: { '--c': hex(next.color) }, onclick: () => openItem(next.id) },
      h('b', {}, c.big), h('span', {}, c.small && h('small', {}, c.small), h('strong', {}, titleOf(next)))),
    stale && h('button', { class: 'nudge', onclick: () => go('settings') }, prefs.lastBackup ? 'It has been over a month since your last backup.' : 'This journal has no backup yet.', h('u', {}, 'Back up')),
    stepper(`${shortDate(start)} – ${start.slice(0, 7) === end.slice(0, 7) ? parse(end).getDate() : shortDate(end)}, ${end.slice(0, 4)}`,
      () => move(-7), () => move(7), async () => { ui.week = weekStart(today(), prefs.sunday); await keepDay(today()); }),
    h('div', { class: 'days' }, Array.from({ length: 7 }, (_, n) => dayCard(addDays(start, n)))),
  ];
}
// Moves the selected day without opening it over the list on a narrow screen.
async function keepDay(d) {
  await closeEditor();
  if (!els) return;
  ui.day = d; ui.detail = null;
  render();
}
function dayCard(d) {
  const all = onDay(d);
  const photos = all.flatMap((i) => i.photos);
  const events = all.filter((i) => i.kind === 'event').length;
  const files = all.reduce((n, i) => n + i.files.length, 0);
  const cls = ['day', all.length && 'full', d === today() && 'today', wide.matches && d === ui.day && 'picked'].filter(Boolean).join(' ');
  return h('button', { class: cls, vars: { '--c': COLORS[weekday(d)][2] }, onclick: () => openDay(d) },
    h('span', { class: 'day-name' }, fmt(d, { weekday: 'long' })),
    h('span', { class: 'day-meta' },
      events > 0 && h('span', { 'aria-label': plural(events, 'countdown') }, icon('hourglass'), String(events)),
      photos.length > 0 && h('span', { 'aria-label': plural(photos.length, 'photo') }, icon('photo'), String(photos.length)),
      files > 0 && h('span', { 'aria-label': plural(files, 'attachment') }, icon('clip'), String(files))),
    h('span', { class: 'day-num' }, d === today() && h('em', {}, 'Today'), String(parse(d).getDate())));
}

// ---- month ----
function monthView() {
  const [y, m] = ui.month.split('-').map(Number);
  const first = iso(new Date(y, m - 1, 1));
  const start = weekStart(first, prefs.sunday);
  const last = iso(new Date(y, m, 0));
  const weeks = Math.ceil((Math.round((parse(last) - parse(start)) / 864e5) + 1) / 7);
  const move = (n) => { const d = new Date(y, m - 1 + n, 1); ui.month = iso(d).slice(0, 7); renderList(); };
  const marks = new Map();
  for (const i of items.values()) (marks.get(i.date) || marks.set(i.date, []).get(i.date)).push(i);
  return [
    topBar('Month'),
    stepper(fmt(first, { month: 'long', year: 'numeric' }), () => move(-1), () => move(1), () => { ui.month = today().slice(0, 7); keepDay(today()); }),
    h('div', { class: 'grid' },
      Array.from({ length: 7 }, (_, n) => h('span', { class: 'dow', vars: { '--c': COLORS[weekday(addDays(start, n))][2] } }, fmt(addDays(start, n), { weekday: 'short' }))),
      Array.from({ length: weeks * 7 }, (_, n) => {
        const d = addDays(start, n), on = marks.get(d) || [];
        const cls = ['cell', d.slice(0, 7) !== ui.month && 'out', d === today() && 'today', d === ui.day && 'picked'].filter(Boolean).join(' ');
        return h('button', { class: cls, 'aria-label': `${longDate(d)}, ${plural(on.length, 'item')}`, onclick: () => keepDay(d) },
          h('b', {}, String(parse(d).getDate())),
          h('span', { class: 'dots' }, on.slice(0, 4).map((i) => h('i', { class: i.kind, vars: { '--c': hex(i.color) } }))));
      })),
    !wide.matches && h('div', { class: 'under' }, dayView(ui.day, false)),
  ];
}

// ---- one day ----
function dayView(d, withBack) {
  const all = onDay(d);
  return [
    h('header', { class: 'day-head', vars: { '--c': COLORS[weekday(d)][2] } },
      withBack && h('button', { class: 'round', 'aria-label': 'Back', onclick: () => { ui.detail = null; render(); } }, icon('left')),
      h('div', {}, h('h2', {}, fmt(d, { weekday: 'long' })), h('p', {}, fmt(d, { month: 'long', day: 'numeric', year: 'numeric' })))),
    all.length ? h('div', { class: 'items' }, all.map(itemCard))
      : h('div', { class: 'nothing' }, h('p', {}, d > today() ? 'Nothing here yet.' : 'You have not written about this day.')),
    h('button', { class: 'pill write', onclick: async () => { ui.day = d; if (!wide.matches && ui.view === 'week') ui.detail = 'day'; await create('entry'); } }, icon('plus'), 'Write an entry'),
  ].filter(Boolean);
}

// ---- countdowns ----
function countdownView() {
  const all = list('event').sort(byTime);
  const soon = all.filter((e) => e.date >= today()), past = all.filter((e) => e.date < today()).reverse();
  const card = (e) => {
    const c = countdown(e.date);
    return h('button', { class: 'count' + (e.photos.length ? ' has-photo' : '') + (e.id === ui.editing ? ' picked' : ''), vars: { '--c': hex(e.color) }, onclick: () => openItem(e.id) },
      e.photos.length > 0 && picture(e.photos[0]),
      h('span', { class: 'count-in' }, h('b', { class: c.n ? '' : 'word' }, c.big), h('small', {}, c.small), h('strong', {}, titleOf(e)), h('span', {}, mediumDate(e.date))));
  };
  return [
    topBar('Countdowns'),
    !all.length && h('div', { class: 'nothing' }, h('p', {}, 'Trips, birthdays, big days. Add one and watch the number drop.'), h('button', { class: 'primary', onclick: () => create('event') }, icon('plus'), 'New countdown')),
    !!soon.length && h('div', { class: 'counts' }, soon.map(card)),
    !!past.length && h('h2', { class: 'sub' }, 'Already happened'),
    !!past.length && h('div', { class: 'counts past' }, past.map(card)),
  ];
}

// ---- tags ----
// Every tag in use, most used first.
function allTags() {
  const n = new Map();
  for (const i of items.values()) for (const t of i.tags) n.set(t, (n.get(t) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function tagEditor(item) {
  const chips = h('div', { class: 'chips' }), ideas = h('div', { class: 'chips ideas' });
  const has = (t) => item.tags.some((x) => x.toLocaleLowerCase() === t.toLocaleLowerCase());
  const add = (text) => {
    for (const part of text.split(/[,#\n]/)) {
      const t = part.trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!t || has(t)) continue;
      // Reuse the spelling already in the journal, so Travel and travel stay one tag.
      item.tags.push(allTags().find(([x]) => x.toLocaleLowerCase() === t.toLocaleLowerCase())?.[0] || t);
      touch(item);
    }
    box.value = ''; draw();
  };
  const box = h('input', { type: 'text', class: 'tag-input', placeholder: 'Add a tag', 'aria-label': 'Add a tag', autocapitalize: 'none', autocomplete: 'off', enterKeyHint: 'done',
    oninput: () => { if (/[,\n]/.test(box.value)) add(box.value); else draw(); },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(box.value); } },
    onblur: () => { if (box.value.trim()) add(box.value); } });
  // Keeps focus in the box while a tag is tapped. Losing it would redraw the row under the finger.
  const hold = { onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault() };
  function draw() {
    chips.replaceChildren(...item.tags.map((t) => h('span', { class: 'chip' }, '#' + t,
      h('button', { ...hold, 'aria-label': `Remove tag ${t}`, onclick: () => { item.tags = item.tags.filter((x) => x !== t); touch(item); draw(); } }, icon('close')))));
    const q = box.value.trim().toLocaleLowerCase();
    ideas.replaceChildren(...allTags().filter(([t]) => !has(t) && t.toLocaleLowerCase().includes(q)).slice(0, 10).map(([t]) =>
      h('button', { class: 'chip', ...hold, onclick: () => add(t) }, icon('plus'), t)));
  }
  draw();
  return h('div', { class: 'tag-area' }, h('strong', {}, 'Tags'), chips, box, ideas);
}

// ---- search ----
function searchView() {
  const results = h('div', { class: 'items' });
  const run = () => {
    const q = ui.query.trim().toLocaleLowerCase();
    const hits = q || ui.tag ? [...items.values()].filter((i) => (!ui.tag || i.tags.includes(ui.tag)) && [i.title, i.body, longDate(i.date), ...i.tags.map((t) => '#' + t), ...i.files.map((f) => f.name)].join('\n').toLocaleLowerCase().includes(q)).sort((a, b) => byTime(b, a)) : [];
    results.replaceChildren(...(hits.length ? hits.slice(0, 100).map((i) => h('div', {}, h('p', { class: 'hit-date' }, longDate(i.date)), itemCard(i)))
      : [h('div', { class: 'nothing' }, h('p', {}, q || ui.tag ? 'No matches.' : 'Search writing, tags, dates and attachment names.'))]));
  };
  const box = h('input', { type: 'search', class: 'search', placeholder: 'Search your journal', 'aria-label': 'Search your journal', value: ui.query, oninput: (e) => { ui.query = e.target.value; run(); } });
  const tags = allTags();
  if (ui.tag && !tags.some(([t]) => t === ui.tag)) ui.tag = null;
  const chips = !!tags.length && h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by tag' }, tags.map(([t, n]) =>
    h('button', { class: 'chip', 'aria-pressed': String(ui.tag === t), onclick: () => { ui.tag = ui.tag === t ? null : t; renderList(); } }, '#' + t, h('small', {}, String(n)))));
  run();
  if (!ui.detail && !ui.tag && !tags.length) setTimeout(() => box.isConnected && box.focus());
  return [topBar('Search'), box, chips, results];
}

// ---- editor ----
const fit = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
function fitText() { document.querySelectorAll('.body-input').forEach(fit); }
addEventListener('resize', fitText);

function editor(item) {
  const event = item.kind === 'event';
  const head = h('header', { class: 'edit-head', vars: { '--c': hex(item.color) } });
  const status = h('p', { class: event ? 'edit-count' : 'edit-day' });
  const update = () => {
    head.style.setProperty('--c', hex(item.color));
    if (event) { const c = countdown(item.date); status.replaceChildren(h('b', {}, c.big), ` ${c.small}`); } else status.textContent = fmt(item.date, { weekday: 'long', month: 'long', day: 'numeric' });
  };
  const flow = flowEditor(item, event);
  const change = (k) => (e) => {
    if (k === 'date' && !e.target.value) { e.target.value = item.date; return; }
    const followed = !event && k === 'date' && item.color === dayColor(item.date);
    item[k] = e.target.value;
    if (followed) { item.color = dayColor(item.date); swatches.querySelectorAll('input').forEach((x) => { x.checked = x.value === item.color; }); }
    if (k === 'date' && !event) ui.day = item.date;
    update(); touch(item);
  };
  const swatches = h('fieldset', { class: 'swatches' }, h('legend', {}, 'Color'), COLORS.map(([id, label, c]) =>
    h('label', { vars: { '--c': c }, title: label }, h('input', { type: 'radio', name: 'color', value: id, checked: item.color === id, 'aria-label': label, onchange: () => { item.color = id; update(); touch(item); } }))));
  const add = (files) => addFiles(item, files, flow);

  head.append(
    h('div', { class: 'row' },
      h('button', { class: 'pill', onclick: back }, 'Done'), h('span', { class: 'grow' }),
      h('button', { class: 'round', 'aria-label': 'Export as PDF', onclick: async () => { await flush(); if (isBlank(item)) toast('Write something first.'); else exportPdf([item], {}); } }, icon('share')),
      h('button', { class: 'round', 'aria-label': event ? 'Delete countdown' : 'Delete entry', onclick: () => remove(item) }, icon('trash'))),
    status,
    event && h('input', { class: 'title-input', placeholder: 'What are you counting down to?', 'aria-label': 'Title', value: item.title, maxLength: 200, oninput: change('title') }) || '',
    h('div', { class: 'row wrap' },
      h('input', { type: 'date', 'aria-label': 'Date', value: item.date, onchange: change('date') }),
      !event && h('input', { type: 'time', 'aria-label': 'Time', value: item.time, onchange: change('time') }) || ''));
  update();

  return [head, h('div', { class: 'edit-body' },
    flow.el,
    h('div', { class: 'row wrap adders' },
      h('button', { class: 'plain', onclick: () => pick({ accept: 'image/*', multiple: true }, add) }, icon('photo'), 'Photos'),
      h('button', { class: 'plain', onclick: () => pick({ accept: 'image/*', capture: 'environment' }, add) }, icon('camera'), 'Camera'),
      h('button', { class: 'plain', onclick: () => pick({ multiple: true }, add) }, icon('clip'), 'Attach a file')),
    h('p', { class: 'hint' }, 'These go in where your cursor is. Tap a picture or file to resize, move or open it.'),
    tagEditor(item),
    swatches)];
}

// The writing, with photos and files placed inside it.
const SIZES = [['Small', 25], ['Medium', 50], ['Large', 75], ['Full', 100]];
function flowEditor(item, event) {
  const blocks = layoutOf(item);
  const el = h('div', { class: 'flow' });
  const areas = new WeakMap(); // one text box per block, so a redraw keeps what is being typed
  let cursor = null, selected = null;
  const info = (id) => item.photos.find((p) => p.id === id) || item.files.find((f) => f.id === id);
  const isPhoto = (id) => item.photos.some((p) => p.id === id);
  const save = () => {
    item.layout = blocks;
    item.body = textOf(blocks);
    const order = new Map(blocks.map((b, i) => [b.id, i]));
    for (const k of ['photos', 'files']) item[k].sort((a, b) => order.get(a.id) - order.get(b.id));
    touch(item);
  };

  function area(b) {
    if (areas.has(b)) return areas.get(b);
    const at = (e) => { cursor = { block: b, pos: e.target.selectionStart }; };
    const t = h('textarea', { class: 'body-input', value: b.text, rows: 1,
      oninput: (e) => { b.text = t.value; at(e); save(); fit(t); },
      onfocus: () => select(null),
      onselect: at, onkeyup: at, onclick: at, onblur: at,
      onkeydown: (e) => {
        // Deleting backward from just after a picture selects it instead of removing it.
        const before = blocks[blocks.indexOf(b) - 1];
        if (e.key === 'Backspace' && !t.selectionStart && !t.selectionEnd && before) { e.preventDefault(); t.blur(); select(before.id); }
      },
      onpaste: (e) => { if (e.clipboardData.files.length) { e.preventDefault(); at(e); addFiles(item, [...e.clipboardData.files], api); } } });
    areas.set(b, t);
    return t;
  }

  function figure(b) {
    const m = info(b.id), photo = isPhoto(b.id), name = photo ? 'Photo' : m.name;
    const tap = () => { if (selected === b.id) show(b.id); else select(b.id); };
    const body = photo ? picture(m, '', b.w > 50)
      : m.thumb ? [picture(m, 'page'), h('span', { class: 'cap' }, m.name)]
        : h('span', { class: 'file' }, icon('file'), h('span', {}, h('strong', {}, m.name), h('small', {}, bytes(m.size))));
    const fig = h('div', { class: 'fig' + (photo || m.thumb ? '' : ' row-file') + (selected === b.id ? ' sel' : ''), 'data-id': b.id, vars: { '--w': b.w / 100 } },
      h('button', { class: 'fig-open', 'aria-label': `${name}, options`, onclick: tap }, body),
      h('span', { class: 'grip', 'aria-hidden': 'true', onpointerdown: (e) => drag(e, b, fig) }));
    return fig;
  }
  const find = (id) => el.querySelector(`.fig[data-id="${id}"]`);
  const repaint = (id) => { const b = blocks.find((x) => x.id === id); if (b && info(id)) find(id)?.replaceWith(figure(b)); };

  function drag(e, b, fig) {
    e.preventDefault(); e.stopPropagation();
    const grip = e.currentTarget, large = b.w > 50;
    const row = fig.parentElement.getBoundingClientRect(), left = fig.getBoundingClientRect().left;
    const slack = fig.getBoundingClientRect().right - e.clientX;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = (ev) => {
      let w = Math.round(((ev.clientX + slack - left) / row.width) * 100);
      for (const [, s] of SIZES) if (Math.abs(w - s) < 3) w = s;
      b.w = Math.min(100, Math.max(15, w));
      fig.style.setProperty('--w', b.w / 100);
    };
    grip.onpointerup = grip.onpointercancel = () => {
      grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
      save();
      if (large !== b.w > 50) repaint(b.id);
      select(b.id);
    };
  }

  function select(id) {
    if (!id && !selected) return;
    selected = id;
    el.querySelectorAll('.tools').forEach((x) => x.remove());
    el.querySelectorAll('.fig').forEach((x) => x.classList.toggle('sel', x.dataset.id === id));
    const fig = id && find(id);
    if (!fig) return;
    cursor = { after: id };
    const b = blocks.find((x) => x.id === id);
    const shift = (dir) => () => { if (move(blocks, id, dir)) { save(); draw(); find(id)?.scrollIntoView({ block: 'nearest' }); } };
    const btn = (label, ic, fn) => h('button', { class: 'round', 'aria-label': label, title: label, onclick: fn }, icon(ic));
    fig.parentElement.after(h('div', { class: 'tools', role: 'toolbar', 'aria-label': 'Picture or file options' },
      h('div', { class: 'sizes' }, SIZES.map(([label, w]) => h('button', { 'aria-pressed': String(b.w === w), onclick: () => { b.w = w; save(); repaint(id); select(id); } }, label))),
      btn('Move up', 'up', shift(-1)), btn('Move down', 'down', shift(1)),
      btn('Write below', 'pencil', () => {
        const i = blocks.indexOf(b);
        if (blocks[i + 1].t !== 'text') blocks.splice(i + 1, 0, text());
        const t = blocks[i + 1];
        if (t.text) t.text = '\n' + t.text; // a fresh line above what is already there
        draw(); area(t).focus(); area(t).setSelectionRange(0, 0);
      }),
      btn('Open', 'open', () => show(id)), btn('Remove', 'trash', () => drop(id))));
  }

  const show = (id) => (isPhoto(id) ? showPhoto(item, item.photos.findIndex((p) => p.id === id), drop) : openFile(info(id)));
  async function drop(id) {
    const photo = isPhoto(id);
    if (!await confirmBox({ title: photo ? 'Remove this photo?' : 'Remove this attachment?', text: photo ? 'It is removed from the journal only. Your Photos library is not touched.' : info(id).name, yes: 'Remove', danger: true })) return;
    item.photos = item.photos.filter((x) => x.id !== id);
    item.files = item.files.filter((x) => x.id !== id);
    blocks.splice(blocks.findIndex((b) => b.id === id), 1);
    tidy(blocks); selected = null; cursor = null;
    save(); draw();
    await flush();
    // Only once the entry itself is saved without it.
    if (!pending) await vault.deleteMedia([id, id + '-t']);
  }

  function draw() {
    const active = document.activeElement, typing = el.contains(active) && active.matches('textarea');
    const range = typing && [active.selectionStart, active.selectionEnd];
    const out = [];
    for (const b of blocks) {
      if (b.t === 'text') {
        const t = area(b);
        if (t.value !== b.text) t.value = b.text;
        out.push(t);
      } else {
        if (!out.at(-1)?.classList.contains('run')) out.push(h('div', { class: 'run' }));
        out.at(-1).append(figure(b));
      }
    }
    const only = blocks.length === 1;
    blocks.forEach((b, i) => {
      if (b.t !== 'text') return;
      const t = area(b), end = i === blocks.length - 1;
      t.classList.toggle('only', only);
      t.placeholder = only ? (event ? 'Notes: plans, packing, who is coming' : 'What happened today?') : end ? 'Write more here' : '';
      t.setAttribute('aria-label', only ? (event ? 'Notes' : 'Entry') : i === 0 ? 'Writing before the picture' : 'Writing after the picture');
    });
    el.replaceChildren(...out);
    el.querySelectorAll('textarea').forEach(fit);
    if (typing && active.isConnected) { active.focus({ preventScroll: true }); active.setSelectionRange(...range); }
    if (selected) { const id = selected; select(id); }
  }
  // Puts a new photo or file at the cursor. The next one goes right after it.
  const place = (id) => { insert(blocks, cursor, id); cursor = { after: id }; selected = null; save(); draw(); };
  const api = { el, place, repaint };
  draw();
  pagePreviews(item, repaint);
  return api;
}

function pick(attrs, then) {
  const input = h('input', { type: 'file', hidden: true, multiple: !!attrs.multiple, accept: attrs.accept || '' });
  if (attrs.capture) input.setAttribute('capture', attrs.capture);
  const end = () => { outside = 0; input.remove(); };
  input.onchange = () => { const f = [...input.files]; end(); if (f.length) then(f); };
  input.oncancel = end;
  document.body.append(input);
  outside = Date.now();
  input.click();
}
const MAX_FILE = 100 * 1048576;
const toJpeg = (img, w, ht, q) => new Promise((ok, no) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = ht;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, ht);
  x.drawImage(img, 0, 0, w, ht);
  c.toBlob((b) => { c.width = c.height = 0; b ? ok(b) : no(new Error('image')); }, 'image/jpeg', q);
});
async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight;
    const size = (max) => { const s = Math.min(1, max / Math.max(W, H)); return [Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))]; };
    const [w, ht] = size(2560);
    const full = file.type === 'image/gif' ? file : await toJpeg(img, w, ht, 0.88);
    return { full, thumb: await toJpeg(img, ...size(720), 0.8), w, h: ht };
  } finally { URL.revokeObjectURL(url); }
}
async function addFiles(item, files, flow) {
  if (!vault.isOpen()) { toast('The journal locked before that was added. Unlock and try again.', 6000); return; }
  const skipped = [];
  working = true;
  toast(files.length > 1 ? `Adding ${files.length} files…` : 'Adding…', 60000);
  try {
    for (const f of files) {
      const id = vault.newId();
      let ready = null;
      if (f.type.startsWith('image/')) { try { ready = await preparePhoto(f); } catch { /* unreadable image: keep it as an attachment */ } }
      if (ready) {
        await vault.putMedia(id, ready.full);
        await vault.putMedia(id + '-t', ready.thumb);
        item.photos.push({ id, w: ready.w, h: ready.h, type: ready.full.type });
      } else {
        if (f.size > MAX_FILE) { skipped.push(f.name); continue; }
        await vault.putMedia(id, f);
        item.files.push({ id, name: f.name, type: f.type || 'application/octet-stream', size: f.size });
      }
      flow.place(id);
      touch(item); await flush();
    }
    await pagePreviews(item, flow.repaint);
    toast(skipped.length ? `Too large to add (over 100 MB): ${skipped.join(', ')}` : 'Added.', skipped.length ? 8000 : 1500);
  } catch (e) { toast(problem(e), 8000); } finally { working = false; lastTouch = Date.now(); }
}
async function remove(item) {
  const what = item.kind === 'event' ? 'countdown' : 'entry';
  if (!isBlank(item) && !await confirmBox({ title: `Delete this ${what}?`, text: 'Its photos and attachments go too. This cannot be undone.', yes: 'Delete', danger: true })) return;
  clearTimeout(saveTimer); pending = null;
  await chain;
  try { await vault.deleteItem(item); } catch { toast('It could not be deleted. Try again.'); return; }
  items.delete(item.id); draft = null; ui.editing = null; dropFulls();
  ui.detail = item.kind === 'entry' && ui.view === 'week' ? 'day' : null;
  render();
}

// ---- viewer ----
async function showPhoto(item, n, drop) {
  let url;
  const close = () => { viewer.close(); };
  viewer.onclose = () => { if (viewer.open) return; URL.revokeObjectURL(url); viewer.replaceChildren(); };
  const show = async (i) => {
    const p = item.photos[i];
    const img = h('img', { alt: `Photo ${i + 1} of ${item.photos.length}` });
    viewer.replaceChildren(img, h('div', { class: 'viewer-bar' },
      h('button', { class: 'round', 'aria-label': 'Close', onclick: close }, icon('close')), h('span', { class: 'grow' }, `${i + 1} of ${item.photos.length}`),
      h('button', { class: 'round', 'aria-label': 'Previous photo', disabled: i === 0, onclick: () => show(i - 1) }, icon('left')),
      h('button', { class: 'round', 'aria-label': 'Next photo', disabled: i === item.photos.length - 1, onclick: () => show(i + 1) }, icon('right')),
      h('button', { class: 'round', 'aria-label': 'Remove photo', onclick: () => {
        close();
        drop(p.id);
      } }, icon('trash'))));
    URL.revokeObjectURL(url);
    try { url = URL.createObjectURL(await vault.getMedia(p.id, p.type)); img.src = url; } catch { toast('That photo could not be opened.'); }
  };
  viewer.showModal();
  await show(n);
}
const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
// Draws the small first-page picture for PDFs that do not have one yet.
// thumb is 2 for pages drawn sharp enough to show large. Earlier ones are drawn again.
async function pagePreviews(item, done) {
  for (const f of item.files.filter((x) => isPdf(x) && x.thumb !== 2 && !x.plain)) {
    try {
      const page = await firstPage(await vault.getMedia(f.id, f.type));
      await vault.putMedia(f.id + '-t', page);
      f.thumb = 2;
      thumbs.get(f.id)?.then((u) => URL.revokeObjectURL(u), () => {});
      thumbs.delete(f.id);
    } catch { if (!vault.isOpen()) return; f.plain = true; } // locked with a password, or damaged
    if (!item.files.includes(f)) continue;
    touch(item); done(f.id);
  }
}
async function openPdf(f, blob) {
  const pages = h('div', { class: 'pages' });
  let stop = () => {};
  const send = () => handOver(blob, f.name, f.name, 'Save it to Files or open it in another app. The copy you share leaves the lock.');
  viewer.onclose = () => { if (viewer.open) return; stop(); viewer.replaceChildren(); };
  viewer.replaceChildren(pages, h('div', { class: 'viewer-bar' },
    h('button', { class: 'round', 'aria-label': 'Close', onclick: () => viewer.close() }, icon('close')), h('span', { class: 'grow' }, f.name),
    h('button', { class: 'round', 'aria-label': 'Save or share', onclick: send }, icon('share'))));
  viewer.showModal();
  try { stop = await showPages(blob, pages); if (!pages.isConnected) stop(); }
  catch { if (pages.isConnected) { viewer.close(); send(); } }
}
async function openFile(f) {
  let blob;
  try { blob = await vault.getMedia(f.id, f.type); } catch { toast('That attachment could not be opened.'); return; }
  if (isPdf(f)) { await openPdf(f, blob); return; }
  const tag = f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : null;
  if (!tag) { await handOver(blob, f.name, f.name, 'Save it to Files or open it in another app. The copy you share leaves the lock.'); return; }
  const url = URL.createObjectURL(blob);
  viewer.onclose = () => { if (viewer.open) return; URL.revokeObjectURL(url); viewer.replaceChildren(); };
  viewer.replaceChildren(h(tag, { src: url, controls: true, playsInline: true }), h('div', { class: 'viewer-bar' },
    h('button', { class: 'round', 'aria-label': 'Close', onclick: () => viewer.close() }, icon('close')), h('span', { class: 'grow' }, f.name)));
  viewer.showModal();
}

// ---- PDF ----
async function exportPdf(chosen, { cover, photos = true }) {
  try {
    const out = await withProgress('Making your PDF', (p) => makePdf(chosen, { cover, photos, progress: p, getPhoto: (x) => (x.thumb ? vault.getMedia(x.id + '-t', 'image/jpeg') : vault.getMedia(x.id, x.type)) }));
    const name = (chosen.length === 1 ? `${chosen[0].date} ${chosen[0].kind === 'event' ? titleOf(chosen[0]) : 'Journal'}` : `Everyday with A ${cover.subtitle}`).replace(/[^\p{L}\p{N} ,.-]/gu, '').trim().slice(0, 80);
    await handOver(out.blob, `${name}.pdf`, 'Your PDF is ready', `${plural(out.pages, 'page')}, ${bytes(out.blob.size)}. A PDF is not locked, so anyone you send it to can read it.${out.failed ? ` ${plural(out.failed, 'photo')} could not be included.` : ''}`);
  } catch (e) { console.error(e); if (dialog.open) dialog.close(); toast('The PDF could not be made. Try a shorter date range.', 7000); }
}
async function choosePdf() {
  const dates = [...items.values()].map((i) => i.date).sort();
  if (!dates.length) { toast('There is nothing to export yet.'); return; }
  const t = today();
  const set = await modal((done) => {
    const from = h('input', { type: 'date', value: `${t.slice(0, 7)}-01` }), to = h('input', { type: 'date', value: t });
    const entries = h('input', { type: 'checkbox', checked: true }), events = h('input', { type: 'checkbox', checked: true }), photos = h('input', { type: 'checkbox', checked: true });
    const range = (a, b) => () => { from.value = a; to.value = b; };
    const [y, m] = t.split('-').map(Number);
    return [h('h2', {}, 'Export as PDF'),
      h('div', { class: 'row wrap' }, [['This month', range(`${t.slice(0, 7)}-01`, iso(new Date(y, m, 0)))], ['This year', range(`${y}-01-01`, `${y}-12-31`)], ['Everything', range(dates[0], dates.at(-1))]]
        .map(([l, f]) => h('button', { class: 'pill', onclick: f }, l))),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'From', from), h('label', { class: 'field' }, 'To', to)),
      h('label', { class: 'check' }, entries, 'Journal entries'), h('label', { class: 'check' }, events, 'Countdowns'), h('label', { class: 'check' }, photos, 'Photos'),
      h('p', { class: 'hint' }, 'A PDF attachment shows its first page. Other files are listed by name.'),
      h('div', { class: 'row end' }, h('button', { class: 'plain', onclick: () => done(null) }, 'Cancel'),
        h('button', { class: 'primary', onclick: () => done({ a: from.value || dates[0], b: to.value || dates.at(-1), entries: entries.checked, events: events.checked, photos: photos.checked }) }, 'Make PDF'))];
  });
  if (!set) return;
  const [a, b] = [set.a, set.b].sort();
  const chosen = [...items.values()].filter((i) => i.date >= a && i.date <= b && (i.kind === 'entry' ? set.entries : set.events)).sort(byTime);
  if (!chosen.length) { toast('Nothing matches those dates.'); return; }
  await exportPdf(chosen, { cover: { title: 'Everyday with A', subtitle: `${mediumDate(a)} to ${mediumDate(b)}` }, photos: set.photos });
}

// ---- backup ----
async function backUp() {
  if (!items.size) { toast('There is nothing to back up yet.'); return; }
  const pw = await modal((done) => {
    const a = h('input', { type: 'password', autocomplete: 'new-password' }), b = h('input', { type: 'password', autocomplete: 'new-password' });
    const err = h('p', { class: 'error', role: 'alert' });
    return [h('h2', {}, 'Back up your journal'),
      h('p', {}, 'This makes one locked file with every entry, countdown, photo and attachment. Choose a password for it. You need that password to restore, and it cannot be recovered.'),
      h('label', { class: 'field' }, 'Backup password', a), h('label', { class: 'field' }, 'Same password again', b), err,
      h('div', { class: 'row end' }, h('button', { class: 'plain', onclick: () => done(null) }, 'Cancel'),
        h('button', { class: 'primary', onclick: () => {
          if (a.value.length < 10) err.textContent = 'Use at least 10 characters. A few random words work well.';
          else if (a.value !== b.value) err.textContent = 'Those do not match.';
          else done(a.value);
        } }, 'Make backup'))];
  });
  if (!pw) return;
  try {
    const { blob, missing } = await withProgress('Making your backup', (p) => vault.makeBackup([...items.values()], pw, p));
    const saved = await handOver(blob, `Everyday with A ${today()}.everyday`, 'Your backup is ready',
      `${bytes(blob.size)}. Save it somewhere other than this iPad, such as iCloud Drive or a USB drive.${missing ? ` ${plural(missing, 'photo or attachment', 'photos or attachments')} could not be read and were left out.` : ''}`);
    if (saved) { prefs.lastBackup = Date.now(); await vault.savePrefs(prefs); if (els) renderList(); }
  } catch (e) { console.error(e); if (dialog.open) dialog.close(); toast('The backup could not be made.', 7000); }
}
const RESTORE_ERR = { 'not-backup': 'That is not an Everyday with A backup.', password: 'That password does not open this backup.', damaged: 'That backup file is damaged or incomplete. Nothing was changed.' };
function restore() {
  pick({}, async ([file]) => {
    const pw = await modal((done) => {
      const a = h('input', { type: 'password', autocomplete: 'off' });
      return [h('h2', {}, 'Restore a backup'), h('p', {}, `${file.name}. Items are added to this journal. If an item is in both, the newer version stays.`),
        h('label', { class: 'field' }, 'Backup password', a),
        h('div', { class: 'row end' }, h('button', { class: 'plain', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'primary', onclick: () => done(a.value) }, 'Restore'))];
    });
    if (!pw) return;
    try {
      const r = await withProgress('Restoring', (p) => vault.restoreBackup(file, pw, items, p));
      dialog.close();
      const { items: rows } = await vault.loadRecords();
      await adopt(rows);
      toast(`${plural(r.added, 'item')} restored${r.kept ? `, ${r.kept} already here` : ''}.`, 6000);
      render();
    } catch (e) { if (dialog.open) dialog.close(); toast(RESTORE_ERR[e.message] || problem(e), 8000); }
  });
}

// ---- settings ----
function applyTheme() { if (prefs.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = prefs.theme; }
function settingsView() {
  const set = (k, num) => async (e) => { prefs[k] = num ? Number(e.target.value) : e.target.value; await vault.savePrefs(prefs); applyTheme(); if (k === 'sunday') { prefs.sunday = !!prefs.sunday; ui.week = null; } };
  const select = (k, opts, num) => h('select', { 'aria-label': k, onchange: set(k, num) }, opts.map(([v, l]) => h('option', { value: v, selected: Number(prefs[k]) === v || prefs[k] === v }, l)));
  const line = (title, text, ctl) => h('div', { class: 'line' }, h('div', {}, h('strong', {}, title), text && h('p', {}, text)), ctl);
  const btn = (label, fn, cls = 'plain') => h('button', { class: cls, onclick: fn }, label);
  const bioSlot = h('span'), space = h('p'), safe = h('p');
  (async () => {
    const on = await vault.hasBiometrics(), can = await vault.biometricsAvailable();
    bioSlot.replaceChildren(on ? btn('Turn off', async () => { await vault.disableBiometrics(); toast('Off. You can also delete the passkey in the Passwords app.', 6000); renderList(); })
      : can ? btn('Turn on', async () => { const pin = await askPin('Enter your PIN'); if (pin) await offerBiometrics(pin); }) : h('em', {}, 'Not available here'));
    space.textContent = `${plural(list('entry').length, 'entry', 'entries')} and ${plural(list('event').length, 'countdown')}, using ${bytes(await vault.usage())}.`;
    safe.textContent = (await vault.askToPersist()) ? 'This iPad has agreed not to clear the journal to free up space.' : 'This device may clear the journal if it runs very low on space. Keep a recent backup.';
  })();
  return [
    topBar('Settings'),
    h('div', { class: 'panel' }, h('h2', {}, 'Lock'),
      line('Face ID or Touch ID', 'Your iPad may offer its passcode if it does not recognize you.', bioSlot),
      line('PIN', null, btn('Change', async () => {
        const proof = await vault.hasBiometrics() ? await modal((done) => [h('h2', {}, 'Confirm it is you'), h('div', { class: 'row end' },
          btn('Cancel', () => done(null)), btn('Use PIN', () => done('pin')), btn('Face ID or Touch ID', () => done('bio'), 'primary'))]) : 'pin';
        if (!proof) return;
        const pin = proof === 'pin' ? await askPin('Enter your current PIN') : null;
        if (proof === 'pin' && !pin) return;
        await modal((done) => [chooseNewPin(async (next) => {
          try { await away(() => vault.changePin(pin ? { pin } : { biometrics: true }, next)); toast('PIN changed.'); } catch { toast('The PIN was not changed.'); }
          done(true);
        }), h('div', { class: 'row end' }, btn('Cancel', () => done(null)))]);
      })),
      line('Lock after leaving the app', 'It also locks after 5 minutes without a touch, or longer if you choose 15 minutes.', select('autolock', [[0, 'Right away'], [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes']], true))),
    h('div', { class: 'panel' }, h('h2', {}, 'Your journal'),
      line('Export as PDF', 'A readable copy to print or share.', btn('Choose dates', choosePdf)),
      line('Back up', prefs.lastBackup ? `Last backup ${mediumDate(iso(new Date(prefs.lastBackup)))}.` : 'No backup yet. Deleting the app, or losing this iPad, loses the journal.', btn('Make backup', backUp, 'primary')),
      line('Restore', 'Bring entries in from a backup file.', btn('Choose file', restore))),
    h('div', { class: 'panel' }, h('h2', {}, 'Look'),
      line('Appearance', null, select('theme', [['auto', 'Match iPad'], ['light', 'Light'], ['dark', 'Dark']])),
      line('Week starts on', null, select('sunday', [[0, 'Monday'], [1, 'Sunday']], true))),
    h('div', { class: 'panel' }, h('h2', {}, 'On this device'), space, safe,
      h('p', {}, 'Nothing is sent anywhere. Entries are encrypted with a key that your PIN or Face ID unlocks. A 6-digit PIN stops someone who picks up your iPad. It would not stop an expert who had already broken into the iPad itself, so keep a passcode on it.'),
      btn('Erase everything', async () => {
        if (await confirmBox({ title: 'Erase the whole journal?', text: 'Every entry, countdown, photo and attachment on this device is deleted, along with the PIN. Backup files you saved elsewhere are not touched.', yes: 'Erase', danger: true, typed: 'ERASE' })) { pending = null; await vault.eraseAll(); location.reload(); }
      }, 'danger-text')),
  ];
}

// ---- start ----
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    prefs = await vault.prefs();
    applyTheme();
    if (await vault.exists()) showLock(); else showWelcome();
  } catch {
    gate(h('div', { class: 'install' }, h('h1', {}, 'The journal could not open'), h('p', {}, 'This browser is blocking storage. Private browsing does this. Open Everyday with A from its Home Screen icon.')));
  }
})();
