// PDF documents in the World: reading them with PDF.js (Mozilla, Apache 2.0), which is loaded from vendor/ only
// when a PDF is opened or added. Browsers too old to run it get a Download button instead, so the PDF opens
// in the device's own PDF app.
import { modal, esc } from './ui.js';

const BASE = new URL('vendor/pdfjs-6.5.438/', location.href).href;
const DOC_OPTS = { isEvalSupported: false, enableXfa: false, useSystemFonts: true, standardFontDataUrl: BASE + 'standard_fonts/', wasmUrl: BASE + 'wasm/' };
let lib = null;
/** Closes a document and its worker (PDF.js 4+ closes through the loading task). */
const end = (doc) => { try { if (doc && doc.loadingTask) doc.loadingTask.destroy(); else if (doc && doc.destroy) doc.destroy(); } catch (e) { /* already closed */ } };

/** PDF.js, or null when this browser can't run it. */
export async function loadPdfjs() {
  if (lib) return lib;
  try {
    const m = await import(BASE + 'pdf.min.js');
    m.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.js';
    lib = m;
    return m;
  } catch (e) { return null; }
}

export function formatBytes(n) {
  if (!n) return '';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0) + ' MB';
}

/** A white-backed JPEG of a page, `width` pixels wide (base64, without the data: prefix). */
async function pageJpeg(page, width) {
  const v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(3, width / v1.width) });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(vp.width)); c.height = Math.max(1, Math.ceil(vp.height));
  const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvas: c, canvasContext: g, viewport: vp }).promise;
  const data = c.toDataURL('image/jpeg', 0.82);
  c.width = c.height = 0;
  return data.slice(data.indexOf(',') + 1);
}

/** The number of pages and a picture of the first one, read from a PDF the user picked.
 *  Null when this browser can't read PDFs or the file can't be opened (it can still be uploaded). */
export async function pdfFacts(file) {
  const pdfjs = await loadPdfjs();
  if (!pdfjs) return null;
  let doc = null;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...DOC_OPTS }).promise;
    const pages = doc.numPages;
    let thumb = '';
    try { thumb = await pageJpeg(await doc.getPage(1), 480); } catch (e) { /* no picture, still a document */ }
    return { pages, thumb };
  } catch (e) {
    return null;
  } finally { end(doc); }
}

/** Fetches a file with a progress callback (bytes so far, total). */
async function fetchBytes(url, onProgress) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(res.status === 404 ? 'This document is gone, or you can’t see it any more.' : 'The document could not be loaded.');
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress && onProgress(got, total);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Opens a PDF in a reader over the page: pages drawn as they scroll into view, zoom, and a download button.
 *  `url` serves the PDF, `dl` downloads it; `name` is shown as the title. */
export function openPdf({ url, dl, name, pages: knownPages }) {
  let doc = null, closed = false, zoom = 1, fit = 1, obs = null, raf = 0;
  const m = modal(name || 'Document', { wide: true, cls: 'pdfv-modal', onClose: () => { closed = true; if (obs) obs.disconnect(); end(doc); window.removeEventListener('resize', onResize); } });
  m.body.innerHTML = `
    <div class="pdfv-bar">
      <span class="pdfv-at muted small" aria-live="polite">${knownPages ? knownPages + (knownPages === 1 ? ' page' : ' pages') : ''}</span>
      <span class="grow"></span>
      <div class="pdfv-zoom" role="group" aria-label="Zoom" hidden>
        <button type="button" class="btn small" data-z="-1" aria-label="Smaller">−</button>
        <button type="button" class="btn small pdfv-pct" data-z="0" title="Fit to width">100%</button>
        <button type="button" class="btn small" data-z="1" aria-label="Bigger">+</button>
      </div>
      <a class="btn small" href="${esc(dl)}" download>Download</a>
    </div>
    <div class="pdfv-pages" tabindex="0"><div class="pdfv-msg muted">Opening the document…</div></div>`;
  const box = m.body.querySelector('.pdfv-pages');
  const at = m.body.querySelector('.pdfv-at');
  const msg = (html) => { box.innerHTML = `<div class="pdfv-msg">${html}</div>`; };
  const fallback = (why) => msg(`<p>${esc(why)}</p><p class="muted small">Download it to read it in your device’s PDF app.</p><a class="btn primary" href="${esc(dl)}" download>Download the PDF</a>`);

  let pageSizes = [];   // natural size (scale 1) of each page
  let slots = [];       // { el, canvas, drawn, task }
  const scale = () => fit * zoom;
  const dpr = () => Math.min(2, window.devicePixelRatio || 1);

  function layout() {
    const s = scale();
    slots.forEach((x, i) => {
      const w = Math.floor(pageSizes[i].w * s), h = Math.floor(pageSizes[i].h * s);
      x.el.style.width = w + 'px'; x.el.style.height = h + 'px';
      release(x);
    });
    const pct = m.body.querySelector('.pdfv-pct'); if (pct) pct.textContent = Math.round(zoom * 100) + '%';
  }
  function release(x) {
    if (x.task) { try { x.task.cancel(); } catch (e) { /* ignore */ } x.task = null; }
    if (x.canvas) { x.canvas.width = x.canvas.height = 0; x.canvas.remove(); x.canvas = null; }
    x.drawn = false;
  }
  async function draw(i) {
    const x = slots[i];
    if (!x || x.drawn || closed) return;
    x.drawn = true;
    try {
      const page = await doc.getPage(i + 1);
      if (closed || !x.drawn) return;
      const vp = page.getViewport({ scale: scale() * dpr() });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
      x.task = page.render({ canvas: c, canvasContext: g, viewport: vp });
      await x.task.promise;
      x.task = null;
      if (closed || !x.drawn) { c.width = c.height = 0; return; }
      if (x.canvas) x.canvas.remove();
      x.canvas = c; x.el.appendChild(c);
    } catch (e) {
      x.task = null;
      if (e && e.name === 'RenderingCancelledException') return;
      x.drawn = false;
    }
  }
  function watch() {
    if (obs) obs.disconnect();
    obs = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const i = Number(en.target.dataset.i);
        if (en.isIntersecting) draw(i); else release(slots[i]);
      }
    }, { root: box, rootMargin: '900px 0px' });
    slots.forEach((x) => obs.observe(x.el));
  }
  function showAt() {
    raf = 0;
    if (!slots.length) return;
    const top = box.scrollTop + 60;
    let n = 1;
    for (let i = 0; i < slots.length; i++) { if (slots[i].el.offsetTop <= top) n = i + 1; else break; }
    at.textContent = `Page ${n} of ${slots.length}`;
  }
  function onResize() {
    if (!doc || !pageSizes.length) return;
    const nf = Math.max(0.2, (box.clientWidth - 24) / pageSizes[0].w);
    if (Math.abs(nf - fit) / fit > 0.05) { fit = nf; layout(); }
  }
  function setZoom(z) {
    const old = scale(), center = (box.scrollTop + box.clientHeight / 2) / Math.max(1, box.scrollHeight);
    zoom = z === 0 ? 1 : Math.max(0.5, Math.min(4, Math.round((zoom * (z > 0 ? 1.25 : 0.8)) * 100) / 100));
    if (scale() === old) return;
    layout();
    box.scrollTop = center * box.scrollHeight - box.clientHeight / 2;
  }

  (async () => {
    const pdfjs = await loadPdfjs();
    if (closed) return;
    if (!pdfjs) return fallback('This browser can’t show PDFs inside the site.');
    let data;
    try {
      data = await fetchBytes(url, (got, total) => {
        if (!closed && total > 2 * 1048576) msg(`<span class="muted">Loading… ${formatBytes(got)} of ${formatBytes(total)}</span>`);
      });
    } catch (e) { if (!closed) msg(`<p class="bad">${esc(e.message)}</p>`); return; }
    if (closed) return;
    try { doc = await pdfjs.getDocument({ data, ...DOC_OPTS }).promise; } catch (e) { if (!closed) fallback('This PDF couldn’t be opened here.'); return; }
    if (closed) { end(doc); return; }
    const all = await Promise.all(Array.from({ length: doc.numPages }, (x, i) => doc.getPage(i + 1)));
    if (closed) return;
    pageSizes = all.map((pg) => { const v = pg.getViewport({ scale: 1 }); return { w: v.width, h: v.height }; });
    box.innerHTML = '';
    slots = pageSizes.map((s, i) => {
      const el = document.createElement('div');
      el.className = 'pdfv-page'; el.dataset.i = String(i);
      el.setAttribute('aria-label', `Page ${i + 1}`);
      box.appendChild(el);
      return { el, canvas: null, drawn: false, task: null };
    });
    fit = Math.max(0.2, (box.clientWidth - 24) / pageSizes[0].w);
    layout(); watch(); showAt();
    m.body.querySelector('.pdfv-zoom').hidden = false;
    m.body.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => setZoom(Number(b.dataset.z))));
    box.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(showAt); }, { passive: true });
    window.addEventListener('resize', onResize);
    box.focus({ preventScroll: true });
  })();
  return m;
}
