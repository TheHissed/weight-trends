// Reads the text in a photo on this device with Tesseract, and picks out the weights. The photo never leaves the phone.
// It copes with print and screenshots. Handwriting and scale displays often come out wrong, so everything is marked to check.
{
const base = new URL('ocr/', document.baseURI).href;
let worker = null;
const start = () => worker ||= (async () => {
  if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = base + 'tesseract.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
  const w = await Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base + 'tesseract-core-simd-lstm.wasm.js', langPath: base.slice(0, -1), workerBlobURL: false, cacheMethod: 'none', gzip: true, errorHandler() { } });
  await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); return w;
})().catch(e => { worker = null; throw e; });
const likely = (v, u) => u === 'kg' ? v >= 20 && v <= 320 : v >= 44 && v <= 700;
function weights(text) {
  text = text.replace(/\b[Il1|]bs?\b/g, 'lb'); // lb is often read as Ib
  const clean = text.split('\n').map(l => l.replace(/\d+(\.\d+)?\s*%/g, ' ').replace(/\b(goal|target)\D{0,12}\d+(\.\d+)?/gi, ' ').replace(/(?<=\d)\s*[.,]\s*(?=\d)/g, '.').replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0').replace(/(?<=\d)[lI|](?=[\d.])/g, '1')
    .replace(/(?<![\d.\/-])([1-6]\d\d)(\d)(?![\d.\/-])/g, (m, a, b) => /^(19|20)\d\d$/.test(m) ? m : `${a}.${b}`)).join('\n'); // a lost decimal point
  const unit = /\bkgs?\b/i.test(text) && !/\blbs?\b/i.test(text) ? 'kg' : /\blbs?\b/i.test(text) ? 'lb' : null, order = new Intl.DateTimeFormat().formatToParts(new Date()).map(p => p.type);
  let rows = L.parseList(clean, unit || 'lb', L.today(), order.indexOf('day') < order.indexOf('month')).rows.filter(r => likely(r.v, unit ? r.u : r.v < 44 ? 'kg' : 'lb'));
  if (rows.length > 3) { const mid = rows.map(r => r.v).sort((a, b) => a - b)[rows.length >> 1]; rows = rows.filter(r => Math.abs(r.v - mid) < mid * .3); } // page numbers and the like
  return rows.map(r => ({ value: r.v, unit: unit ? r.u : null, date: r.dated ? r.d : null, role: null }));
}
window.photoReader = {
  limits: async () => ({ images: { mediaTypes: [], maxInputBytes: 0 } }), // none as they are: app.js turns each photo upright and to a fair size first
  async json(prompt, { images }) {
    const w = await start(), { data } = await w.recognize(images), readings = weights(data.text);
    return { kind: readings.length > 1 ? 'log' : 'scale', readings, sure: data.confidence >= 85 };
  }
};
window.photoWeights = weights;
}
