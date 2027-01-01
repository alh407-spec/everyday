// Small helpers shared by every screen. User text only ever reaches the page
// through textContent or value, never as HTML.

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k in el && k !== 'list' && k !== 'role') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const PATHS = {
  week: 'M4 5.5h16M4 12h16M4 18.5h16',
  month: 'M4 6.5h16v13.5H4zM4 10.5h16M8.5 3.5v4M15.5 3.5v4',
  hourglass: 'M6.5 3.5h11M6.5 20.5h11M8 3.5v3.7l4 4.8 4-4.8V3.5M8 20.5v-3.7l4-4.8 4 4.8v3.7',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
  plus: 'M12 5v14M5 12h14',
  lock: 'M6 10.5h12v9.5H6zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5',
  search: 'M10.8 17.6a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6zM15.8 15.8 20.5 20.5',
  photo: 'M4 5h16v14H4zM4 16l4.8-4.8 4.2 4.2 2.6-2.6L20 17M15.3 9.2h.01',
  camera: 'M4 7.5h3.6L9 5h6l1.4 2.5H20v11.5H4zM12 16.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z',
  clip: 'M19 11.2l-7.4 7.4a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3.1 3.1 0 0 1 4.4 4.4l-7.7 7.7a1.5 1.5 0 0 1-2.2-2.2l7-7',
  trash: 'M4.5 7h15M9.5 7V4h5v3M6.5 7l.8 13h9.4l.8-13M10.3 11v5.5M13.7 11v5.5',
  share: 'M12 15V3.8M8 7.5l4-4 4 4M7.5 11H5v9.5h14V11h-2.5',
  left: 'M14.5 5.5 8 12l6.5 6.5',
  right: 'M9.5 5.5 16 12l-6.5 6.5',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M8.5 5.5H20.5v13H8.5L3 12zM11.5 9.5l5 5M16.5 9.5l-5 5',
  finger: 'M7 19c1-2 1.5-4.3 1.5-7a3.5 3.5 0 0 1 7 0c0 3-.4 5.5-1.3 8M12 12c0 3.5-.6 6-1.8 8.5M4.7 16c.5-1.3.8-2.6.8-4a6.5 6.5 0 0 1 11-4.7M18.3 10c.3 2.7.1 5.3-.5 8',
  up: 'M5.5 14.5 12 8l6.5 6.5',
  down: 'M5.5 9.5 12 16l6.5-6.5',
  open: 'M13.5 4.5h6v6M19.5 4.5l-8 8M17 14v5.5H4.5V7H10',
  pencil: 'M4.5 19.5l1-4L16 5l3 3L8.5 18.5zM13.5 7.5l3 3',
  tag: 'M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5zM8.2 8.2h.01',
  file: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name]);
  s.append(p);
  return s;
}

// The eight colors. Index 0-6 are Monday to Sunday.
export const COLORS = [
  ['coral', 'Coral', '#FF7D6E'], ['tangerine', 'Tangerine', '#FFA447'],
  ['sun', 'Sunshine', '#FFD541'], ['lime', 'Lime', '#A3DE55'],
  ['teal', 'Teal', '#3AD3B5'], ['sky', 'Sky', '#63BDFF'],
  ['violet', 'Violet', '#B794FF'], ['pink', 'Pink', '#FF8DCB'],
];
export const hex = (name) => (COLORS.find((c) => c[0] === name) || COLORS[6])[2];

// Dates are plain 'YYYY-MM-DD' strings, so time zones never move an entry.
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
export function daysBetween(a, b) {
  const u = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((u(b) - u(a)) / 864e5);
}
export const weekday = (s) => (parse(s).getDay() + 6) % 7; // Monday = 0
export const dayColor = (s) => COLORS[weekday(s)][0];
export function weekStart(s, sundayFirst) {
  return addDays(s, -(sundayFirst ? (weekday(s) + 1) % 7 : weekday(s)));
}
const F = {};
export function fmt(s, opts) {
  const k = JSON.stringify(opts);
  return (F[k] ||= new Intl.DateTimeFormat(undefined, opts)).format(parse(s));
}
export const longDate = (s) => fmt(s, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const shortDate = (s) => fmt(s, { month: 'short', day: 'numeric' });
export const mediumDate = (s) => fmt(s, { month: 'short', day: 'numeric', year: 'numeric' });
export function clock(t) {
  if (!t) return '';
  const [a, b] = t.split(':').map(Number);
  return new Date(2000, 0, 1, a, b).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
export function countdown(date) {
  const n = daysBetween(today(), date);
  if (n === 0) return { n, big: 'Today', small: '' };
  const a = Math.abs(n);
  return { n, big: String(a), small: `${a === 1 ? 'day' : 'days'} ${n > 0 ? 'to go' : 'ago'}` };
}
export function bytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(1)} GB`;
}
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
