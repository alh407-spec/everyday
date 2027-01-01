// Where photos and files sit inside the writing. An entry is a list of blocks:
//   { t: 'text', text, glue }   glue: this text was cut mid-line, so rejoin it with no line break
//   { t: 'media', id, w }       w: width as a percentage of the page
// item.body always holds the plain text too, for search and for older versions.

const DEFAULT_W = 50;
export const text = (s = '', glue) => ({ t: 'text', text: s, ...(glue ? { glue } : {}) });
const join = (a, b, glue) => (!a ? b : !b ? a : a + (glue ? '' : '\n') + b);
export const textOf = (blocks) => blocks.reduce((s, b) => (b.t === 'text' ? join(s, b.text, b.glue) : s), '');

// Joins neighboring text, drops empty text between pictures, and keeps a place
// to write at the start and the end.
export function tidy(blocks) {
  const out = [];
  blocks.forEach((b, i) => {
    const last = out.at(-1);
    if (b.t === 'text' && last?.t === 'text') last.text = join(last.text, b.text, b.glue);
    else if (b.t === 'text' && !b.text && i > 0 && blocks.slice(i + 1).some((x) => x.t === 'media')) return;
    else out.push(b);
  });
  if (out[0]?.t !== 'text') out.unshift(text());
  if (out.at(-1).t !== 'text') out.push(text());
  blocks.splice(0, blocks.length, ...out);
  return blocks;
}

// Entries from earlier versions have no layout: their writing comes first and
// everything attached follows it. The same applies if the text was changed by a
// version that did not know about layouts, so the writing is never lost.
export function layoutOf(item) {
  const own = item.layout && textOf(item.layout) === item.body;
  const blocks = own ? item.layout.map((b) => ({ ...b })) : [text(item.body)];
  const ids = new Set([...item.photos, ...item.files].map((m) => m.id));
  const seen = new Set();
  const kept = blocks.filter((b) => b.t === 'text' || (ids.has(b.id) && !seen.has(b.id) && seen.add(b.id)));
  for (const id of ids) if (!seen.has(id)) kept.push({ t: 'media', id, w: DEFAULT_W });
  return tidy(kept);
}

// at: { block, pos } for a cursor, { after: id } for a picture, or null for the end.
export function insert(blocks, at, id) {
  const media = { t: 'media', id, w: DEFAULT_W };
  const beside = at?.after ? blocks.findIndex((b) => b.id === at.after) : -1;
  if (beside >= 0) blocks.splice(beside + 1, 0, media);
  else {
    let i = at?.block ? blocks.indexOf(at.block) : -1;
    let pos = at?.pos;
    if (i < 0) { i = blocks.length - 1; pos = blocks[i].text.length; }
    const b = blocks[i];
    let before = b.text.slice(0, pos), after = b.text.slice(pos), glue = false;
    if (before.endsWith('\n')) before = before.slice(0, -1);
    else if (after.startsWith('\n')) after = after.slice(1);
    else glue = !!(before && after);
    b.text = before;
    blocks.splice(i + 1, 0, media, text(after, glue));
  }
  return tidy(blocks);
}

// Moves a picture past its neighbor, or past one paragraph. False at either end.
export function move(blocks, id, dir) {
  const i = blocks.findIndex((b) => b.id === id);
  const m = blocks[i], near = blocks[i + dir];
  if (!near) return false;
  if (near.t === 'media') { blocks[i] = near; blocks[i + dir] = m; return true; }
  if (!near.text.trim() && (i + dir === 0 || i + dir === blocks.length - 1)) return false;
  const t = near.text;
  if (dir < 0) {
    const cut = t.replace(/\n+$/, '').lastIndexOf('\n');
    if (cut < 0) blocks.splice(i - 1, 2, m, near);
    else { near.text = t.slice(0, cut); blocks.splice(i, 1, m, text(t.slice(cut + 1))); }
  } else {
    const head = t.match(/^\n*[^\n]*/)[0];
    if (head.length === t.length) blocks.splice(i, 2, near, m);
    else { near.text = head; blocks.splice(i, 2, near, m, text(t.slice(head.length + 1))); }
  }
  tidy(blocks);
  return true;
}
