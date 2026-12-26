// The phone copy keeps everything in this device's own storage. Nothing here talks to a server.
{
const opened = new Promise((ok, no) => {
  const r = indexedDB.open('weight-trends', 1); // changing this name would lose what people have saved
  r.onupgradeneeded = () => r.result.createObjectStore('docs');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
opened.catch(() => { });
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };
// Runs one change as a single step, so a weight is either saved whole or not at all.
const change = async fn => { const db = await opened; await new Promise((ok, no) => { const t = db.transaction('docs', 'readwrite'); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error || new Error('not saved')); fn(t.objectStore('docs')); }); await tell(); };
const all = async () => { const db = await opened; return new Promise((ok, no) => { const out = [], c = db.transaction('docs').objectStore('docs').openCursor(); c.onsuccess = () => { const x = c.result; if (!x) return ok(out); out.push([x.key, x.value]); x.continue(); }; c.onerror = () => no(c.error); }); };
let next = null; const tell = async () => { const docs = await all(); next?.({ empty: !docs.length, metadata: { fromCache: false }, docs: docs.map(([id, v]) => ({ id, data: () => v })) }); };
const quota = e => { if (e?.name === 'QuotaExceededError') e = { code: 'quota_exceeded' }; throw e; };
const log = {
  onSnapshot(f, no) { next = f; tell().catch(no); },
  doc: id => ({
    update: v => change(s => { const g = s.get(id); g.onsuccess = () => s.put(merge(g.result || {}, v), id); }).catch(quota),
    set: v => change(s => s.put(v, id)).catch(quota), delete: () => change(s => s.delete(id))
  })
};
// Hands over a file: through the share sheet on a phone, where Save to Files is, and as a download elsewhere.
const downloads = { async save({ filename, data }) {
  const type = filename.endsWith('.csv') ? 'text/csv' : filename.endsWith('.json') ? 'application/json' : 'text/plain', touch = matchMedia('(pointer:coarse)').matches;
  const file = [new File([data], filename, { type }), new File([data], filename + '.txt', { type: 'text/plain' })].find(f => navigator.canShare?.({ files: [f] }));
  if (touch && file) { try { return await navigator.share({ files: [file] }); } catch (e) { throw { code: e.name === 'AbortError' ? 'cancelled' : 'failed' }; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
} };
window.phoneApp = true;
window.claude = { use: async name => name === 'db' ? opened.then(() => ({ collection: () => log }), () => null) : name === 'user' ? { id: async () => 'me' } : name === 'downloads' ? downloads : name === 'sample' ? window.photoReader : null };
navigator.storage?.persist?.().catch(() => { });
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id), say = (t, ms) => { const el = $('toast'); if (!el.hidden) return; el.firstChild.textContent = t; el.lastChild.hidden = true; el.hidden = false; setTimeout(() => { if (el.firstChild.textContent === t) el.hidden = true; }, ms); };
  // On an iPhone, Safari and the Home Screen app keep separate logs, so point people to the app before they type anything.
  if (navigator.standalone === false) { $('warn').textContent = 'Add this page to your Home Screen, then use it from there: tap Share, then Add to Home Screen. Anything saved here in Safari stays in Safari.'; $('warn').hidden = false; }
  // Once every file is stored the app opens with no connection. An installed copy looks for a new version when it is opened,
  // and starts using it the next time, or straight away if nothing is being typed.
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller; let fresh = false;
    const busy = () => document.querySelector('dialog[open]') || $('w').value, restart = () => { if (fresh && !busy()) { fresh = false; location.reload(); } };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { fresh = true; restart(); } else say('Stored on this device. It now works with no internet.', 7000); });
    navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) { restart(); r.update().catch(() => { }); } })).catch(() => { });
  }
});
}
