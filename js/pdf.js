// Builds the PDF on the device. Each page is painted on a canvas so emoji and
// every alphabet print as they look on screen, with an invisible text layer on
// top so Latin text can still be searched and copied.
import { layoutOf } from './layout.js';
import { hex, longDate, mediumDate, clock, countdown, bytes } from './util.js';

const W = 612, H = 792, M = 54, SCALE = 2.5; // US Letter, in points
const INK = '#1B1026', SOFT = '#6A6075';
const HEAD = 'Bricolage, system-ui, sans-serif';
const BODY = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';

function loadLib() {
  if (window.jspdf) return Promise.resolve();
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'vendor/jspdf.umd.min.js';
    s.onload = ok; s.onerror = () => no(new Error('PDF library failed to load'));
    document.head.append(s);
  });
}
async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try { await img.decode(); return { img, free: () => URL.revokeObjectURL(url) }; }
  catch (e) { URL.revokeObjectURL(url); throw e; }
}

export async function makePdf(items, { cover, photos, getPhoto, progress = () => {} }) {
  await loadLib();
  await Promise.all([document.fonts.load(`800 20px Bricolage`), document.fonts.load(`600 20px Bricolage`)]);
  const pdf = new window.jspdf.jsPDF({ unit: 'pt', format: 'letter', compress: true });
  pdf.setProperties({ title: cover?.title || items[0]?.title || 'Everyday with A', creator: 'Everyday with A' });
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE; canvas.height = H * SCALE;
  const c = canvas.getContext('2d');
  let y = M, page = 0, hidden = [], failed = 0;

  function start() {
    c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    y = M; hidden = []; page++;
  }
  function finish(footer = true) {
    if (footer) {
      c.font = `500 9px ${BODY}`; c.fillStyle = SOFT;
      c.fillText('Everyday with A', M, H - 28);
      c.textAlign = 'right'; c.fillText(String(page), W - M, H - 28); c.textAlign = 'left';
    }
    if (page > 1) pdf.addPage('letter', 'portrait');
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.86), 'JPEG', 0, 0, W, H);
    pdf.setFont('helvetica');
    for (const t of hidden) {
      pdf.setFontSize(t.size);
      const gap = t.text.length > 1 ? (t.width - pdf.getTextWidth(t.text)) / t.text.length : 0;
      pdf.text(t.text, t.x, t.y, { renderingMode: 'invisible', charSpace: gap });
    }
    pdf.setCharSpace?.(0);
  }
  const room = (need) => { if (y + need > H - M) { finish(); start(); } };

  function write(text, x, base, size, font, color) {
    c.font = font; c.fillStyle = color;
    c.fillText(text, x, base);
    const latin = text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7e\xa0-\xff]/g, '').trim();
    if (latin) hidden.push({ text: latin, x, y: base, size, width: c.measureText(text).width });
  }
  function wrap(text, font, width) {
    c.font = font;
    const fits = (s) => c.measureText(s).width <= width;
    const lines = [];
    for (const para of text.replace(/\t/g, '    ').split('\n')) {
      let line = '';
      for (const word of para.split(/(?<=\s)/)) {
        if (fits((line + word).trimEnd())) { line += word; continue; }
        if (line) { lines.push(line.trimEnd()); line = ''; }
        if (fits(word.trimEnd())) { line = word; continue; }
        for (const ch of (Intl.Segmenter ? [...new Intl.Segmenter().segment(word)].map((s) => s.segment) : [...word])) {
          if (!fits(line + ch)) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function para(text, size, lead, font, color) {
    for (const line of wrap(text, font, W - 2 * M)) {
      room(lead);
      if (line) write(line, M, y + size, size, font, color);
      y += lead;
    }
  }
  function picture(img, x, top, w, ht) {
    c.save();
    c.beginPath(); c.roundRect(x, top, w, ht, 8); c.clip();
    c.drawImage(img, x, top, w, ht);
    c.restore();
  }

  // Lays pictures out in rows at the widths chosen in the journal.
  async function pictures(run) {
    const full = W - 2 * M, gap = 10, tallest = H - 2 * M - 70;
    let row = [], used = 0;
    const flushRow = () => {
      if (!row.length) return;
      const ht = Math.max(...row.map((g) => g.ht));
      room(ht);
      let x = M;
      for (const g of row) { picture(g.img, x, y, g.w, g.ht); x += g.w + gap; g.free(); }
      y += ht + gap;
      row = []; used = 0;
    };
    if (run.length) y += 8;
    for (const { w: share, m } of run) {
      let got;
      try { got = await loadImage(await getPhoto(m)); } catch { failed++; continue; }
      let w = full * (share / 100) - gap * (1 - share / 100);
      let ht = (w * got.img.naturalHeight) / got.img.naturalWidth;
      if (ht > tallest) { w *= tallest / ht; ht = tallest; }
      if (row.length && used + w > full + 0.5) flushRow();
      row.push({ ...got, w, ht }); used += w + gap;
    }
    flushRow();
  }

  if (cover) {
    start();
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#9B4DFF'; c.font = `800 300px ${HEAD}`; c.textAlign = 'center';
    c.fillText('A', W / 2, 400); c.textAlign = 'left';
    ['coral', 'tangerine', 'sun', 'lime', 'teal', 'sky', 'violet'].forEach((n, i) => {
      c.fillStyle = hex(n); c.beginPath(); c.arc(W / 2 + (i - 3) * 30, 470, 8, 0, 7); c.fill();
    });
    const mid = (t, base, size, font, color) => {
      c.font = font; write(t, (W - c.measureText(t).width) / 2, base, size, font, color);
    };
    mid('Everyday with A', 560, 38, `800 38px ${HEAD}`, '#fff');
    mid(cover.subtitle, 592, 15, `500 15px ${BODY}`, '#CFC6DA');
    finish(false);
  }

  start();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    progress(i, items.length);
    if (y > M) y += 26;
    const titleFont = `800 23px ${HEAD}`;
    const titleLines = it.title ? wrap(it.title, titleFont, W - 2 * M) : [];
    room(26 + Math.min(titleLines.length, 4) * 28 + (it.body ? 34 : 0));

    const cd = it.kind === 'event' ? countdown(it.date) : null;
    const label = cd ? mediumDate(it.date) + (cd.n < 0 ? '' : `  ·  ${cd.big} ${cd.small}`.trimEnd()) : longDate(it.date) + (it.time ? `  ·  ${clock(it.time)}` : '');
    const lf = `600 10.5px ${BODY}`;
    c.font = lf;
    c.fillStyle = hex(it.color);
    c.beginPath(); c.roundRect(M, y, c.measureText(label).width + 20, 20, 10); c.fill();
    write(label, M + 10, y + 13.8, 10.5, lf, INK);
    y += 28;
    for (const l of titleLines) { room(28); write(l, M, y + 21, 23, titleFont, INK); y += 28; }
    const blocks = layoutOf(it);
    const shown = new Map([...it.photos, ...it.files.filter((f) => f.thumb)].map((m) => [m.id, m]));
    y += 4;
    for (let n = 0; n < blocks.length; n++) {
      if (blocks[n].t === 'text') {
        if (blocks[n].text.trim()) para(blocks[n].text, 11.5, 17.5, `400 11.5px ${BODY}`, INK);
        continue;
      }
      const run = [];
      while (blocks[n]?.t === 'media') run.push(blocks[n++]);
      n--;
      await pictures(photos ? run.filter((b) => shown.has(b.id)).map((b) => ({ w: b.w, m: shown.get(b.id) })) : []);
      const named = it.files.filter((f) => run.some((b) => b.id === f.id));
      if (named.length) { para('Attached in the app: ' + named.map((f) => `${f.name} (${bytes(f.size)})`).join(', '), 9.5, 14, `500 9.5px ${BODY}`, SOFT); y += 6; }
    }
    if (it.tags.length) { y += 6; para(it.tags.map((t) => '#' + t).join('   '), 9.5, 14, `600 9.5px ${BODY}`, SOFT); }
    await new Promise((r) => setTimeout(r)); // let the screen breathe
  }
  finish();
  canvas.width = canvas.height = 0;
  return { blob: pdf.output('blob'), pages: page, failed };
}
