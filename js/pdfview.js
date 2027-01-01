// Shows PDF attachments inside the journal, without handing them to another app.
let lib;
async function open(blob) {
  lib ||= import('../vendor/pdfjs/pdf.min.mjs');
  const pdfjs = await lib;
  const at = (p) => new URL(`../vendor/pdfjs/${p}`, import.meta.url).href;
  pdfjs.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), standardFontDataUrl: at('fonts/'), wasmUrl: at('wasm/'), useWasm: false, enableXfa: false });
  try { return { task, doc: await task.promise }; } catch (e) { task.destroy(); throw e; }
}
async function paint(page, canvas, width) {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  canvas.style.aspectRatio = `${base.width} / ${base.height}`;
  await page.render({ canvas, viewport }).promise;
}

export async function firstPage(blob) {
  const { task, doc } = await open(blob);
  try {
    const canvas = document.createElement('canvas');
    await paint(await doc.getPage(1), canvas, 1200);
    return await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('page'))), 'image/jpeg', 0.85));
  } finally { task.destroy(); }
}

// Pages are drawn as they come near the screen and cleared once they are far
// away, so a long document does not use up the iPad's memory. Returns a stop function.
export async function showPages(blob, box) {
  const { task, doc } = await open(blob);
  const width = Math.min(box.clientWidth, 900) * Math.min(devicePixelRatio || 1, 2);
  const near = new Set();
  const seen = new IntersectionObserver((list) => list.forEach(async ({ target, isIntersecting }) => {
    if (!isIntersecting) { near.delete(target); if (!target.busy) target.width = target.height = 0; return; }
    near.add(target);
    if (target.busy || target.width) return;
    target.busy = true;
    try { await paint(await doc.getPage(target.number), target, width); } catch { /* one bad page should not hide the rest */ }
    target.busy = false;
    if (!near.has(target)) target.width = target.height = 0;
  }), { root: box, rootMargin: '800px 0px' });
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  for (let n = 1; n <= doc.numPages; n++) {
    const c = document.createElement('canvas');
    c.width = c.height = 0; c.number = n;
    c.style.aspectRatio = `${first.width} / ${first.height}`;
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Page ${n} of ${doc.numPages}`);
    box.append(c); seen.observe(c);
  }
  return () => { seen.disconnect(); near.clear(); task.destroy(); };
}
