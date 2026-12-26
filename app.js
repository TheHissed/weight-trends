{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hue = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Pink', 'Green', 'Violet', 'Red'];
// Each person's line in Compare. The first shade is for the baby blue graph, the pair is for swatches on the page [light, dark].
const line = [['#1c56b8', '#338ced'], ['#b04510', '#e76624'], ['#007558', '#00a888'], ['#8a5c00', '#d28e05'], ['#b02a62', '#e24d8b'], ['#0b6b1c', '#0aac23'], ['#5638c4', '#9887ef'], ['#b92a2b', '#eb6263']];
const ld = p => `light-dark(${p[0]},${p[1]})`;
const RANGES = [['1M', 30, 'month'], ['3M', 91, '3 months'], ['6M', 182, '6 months'], ['1Y', 365, 'year'], ['All', 0, '']];
const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2026, 11, 25)).map(p => p.type);
const dayFirst = parts.indexOf('day') < parts.indexOf('month');
const firstDay = (() => { try { const l = new Intl.Locale(navigator.language), w = l.getWeekInfo?.() ?? l.weekInfo; if (w) return w.firstDay % 7; } catch { } return /US|CA|MX|BR|JP|IN/.test(navigator.language) ? 0 : 1; })();
const fmtD = (n, o) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(new Date(n * L.DAY));
const one = v => v.toFixed(1);
const phone = !!window.phoneApp; // the copy that is installed on a phone, keeps its log there and reads photos itself (see phone.js)
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const local = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch { } } };

let docs = new Map(), store = null, loaded = false;
let people = [], logs = {}, notes = {}, editN = null, unit = /US|LR|MM/.test(navigator.language.split('-')[1] || '') ? 'lb' : 'kg';
let sel = local.get('sel'), range = local.get('range') || '3M', mode = local.get('mode') || 'c', showAll = false;
let dTouched = false, review = null, editing = null, editP = null, reader = null, armed = false;

/* ---------- storage: one document per person, and one per person per year of weights ---------- */
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };
const memory = () => ({ async put(id, v) { docs.set(id, merge(docs.get(id) || {}, v)); derive(); }, async del(id) { docs.delete(id); derive(); } });
const live = col => ({
  async put(id, v) { // update merges, so two devices adding weights don't overwrite each other
    try { await col.doc(id).update(v); } catch (e) { if (e.code !== 'invalid_argument') throw e; await col.doc(id).set(v); }
  }, del: id => col.doc(id).delete()
});
let chain = Promise.resolve();
const write = jobs => chain = chain.catch(() => { }).then(async () => { for (const [id, v] of jobs) v === null ? await store.del(id) : await store.put(id, v); })
  .then(() => true, e => { toast(e.code === 'quota_exceeded' ? 'Storage is full, so that was not saved.' : "That didn't save. Check your connection and try again."); return false; });
// changes: [{id, from, to}] where from/to are entries with pid, or null. Swapping from and to undoes it.
// A change with note: true is a note on the graph, such as a cut, kept in one document per person.
function change(list) {
  const jobs = new Map(), put = (e, id, v) => { const k = `y_${e.pid}_${e.d.slice(0, 4)}`; if (!jobs.has(k)) jobs.set(k, { type: 'log', pid: e.pid, e: {} }); jobs.get(k).e[id] = v; };
  const tell = (e, id, v) => { const k = 't_' + e.pid; if (!jobs.has(k)) jobs.set(k, { type: 'notes', pid: e.pid, e: {} }); jobs.get(k).e[id] = v; };
  for (const { id, from, to, note } of list) if (note) { if (from) tell(from, id, null); if (to) tell(to, id, { d: to.d, end: to.end || null, t: to.t, at: to.at }); }
  for (const { id, from, to, note } of list) if (!note) { if (from) put(from, id, null); if (to) put(to, id, { d: to.d, v: to.v, u: to.u, at: to.at, k: to.k || null }); }
  return write([...jobs]);
}
const undoable = async (list, msg) => { if (await change(list)) toast(msg, () => change(list.map(c => ({ ...c, from: c.to, to: c.from })))); };
function derive() {
  people = []; logs = {}; notes = {};
  for (const [id, x] of docs) {
    if (x.type === 'person') people.push({ ...x, id: id.slice(2), slot: (x.slot | 0) % 8, name: String(x.name || 'Unnamed') });
    else if (x.type === 'log') for (const k in x.e || {}) { const e = x.e[k]; if (e && L.number(e.v) && /^\d{4}-\d\d-\d\d$/.test(e.d)) (logs[x.pid] ||= []).push({ id: k, pid: x.pid, d: e.d, v: +e.v, u: e.u === 'kg' ? 'kg' : 'lb', at: +e.at || 0, k: e.k === 'd' || e.k === 'n' ? e.k : null }); }
    else if (x.type === 'notes') for (const k in x.e || {}) { const n = x.e[k], day = d => /^\d{4}-\d\d-\d\d$/.test(d); if (n && n.t && day(n.d)) (notes[x.pid] ||= []).push({ id: k, pid: x.pid, d: n.d, end: day(n.end) ? n.end : null, t: String(n.t).slice(0, 60), at: +n.at || 0 }); }
    else if (id === 'prefs' && x.unit) unit = x.unit === 'kg' ? 'kg' : 'lb';
  }
  people.sort((a, b) => (a.made || 0) - (b.made || 0));
  for (const k in logs) logs[k].sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.at - b.at);
  render();
}
async function open() {
  const slow = setTimeout(() => { if (!loaded) $('hi').textContent = 'Still trying to reach your log…'; }, 10000);
  let col = null;
  try {
    const [db, user] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')]);
    const id = db && await user?.id(); if (id) col = db.collection('data/users/' + id);
  } catch { }
  if (!col) { clearTimeout(slow); store = memory(); loaded = true; warn(phone ? "This browser won't let the app save, so nothing you add will be kept. Private Browsing causes this." : 'Nothing you add here will be kept. Open this page signed in to Claude to save your log.'); return derive(); }
  store = live(col);
  col.onSnapshot(s => {
    if (s.empty && s.metadata.fromCache && !loaded) return;
    clearTimeout(slow); loaded = true; docs = new Map(s.docs.map(x => [x.id, x.data()])); derive();
  }, () => { clearTimeout(slow); warn('The connection to your log was lost. Reload the page to carry on.'); if (!loaded) $('hi').textContent = "Your log couldn't be opened"; $('save').disabled = true; });
}
const warn = t => { $('warn').textContent = t; $('warn').hidden = false; };
let toastT; function toast(msg, undo) {
  const t = $('toast'); t.firstChild.textContent = msg; t.lastChild.hidden = !undo; t.hidden = false;
  t.lastChild.onclick = () => { t.hidden = true; undo(); }; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, undo ? 9000 : 6000);
}

/* ---------- page ---------- */
const who = () => people.find(p => p.id === sel);
// The plain screen is the default. It never applies before the first person is added.
let lean = local.get('lean') !== 'no';
function fold() {
  document.body.classList.toggle('lean', lean && people.length > 0);
  $('toggle').textContent = lean ? 'Show list and options' : 'Hide list and options'; $('toggle').setAttribute('aria-expanded', !lean);
}
const isAll = () => sel === 'all' && people.length > 1;
// Weekly averages are a setting on each person. Compare uses them for everyone if anyone has them on, so the lines match.
const weekly = () => isAll() ? people.some(p => p.weekly) : !!who()?.weekly;
// k marks what stays in the log but off the graph: 'd' a daily weight behind a written weekly average, 'n' a side note.
// A person's max is the top of their graph, and anything heavier is treated as a misread number.
const plotted = p => (logs[p.id] || []).filter(e => !e.k && !(p.max && L.conv(e.v, e.u, 'lb') > L.conv(p.max, p.mu, 'lb') + .001));
const points = p => weekly() ? L.weeks(plotted(p), unit, firstDay) : L.series(plotted(p), unit);
const spans = p => L.periods(notes[p.id] || [], L.num(L.today()));
const short = n => fmtD(n, { day: 'numeric', month: 'short' });
// Week 1 is the first week with a weight on the graph: this person's, or in Compare the earliest of anyone's.
const week1 = () => { const f = (isAll() ? people : [who()]).map(p => plotted(p)[0]).filter(Boolean).map(e => L.num(e.d)); return L.weekOf(f.length ? Math.min(...f) : L.num(L.today()), firstDay); };
const weekNo = n => Math.max(1, (L.weekOf(n, firstDay) - week1()) / 7 + 1);
const when = n => `Week ${weekNo(n)}${weekly() ? '' : `, ${fmtD(n, { weekday: 'short' })}`}`;
const signed = v => { const s = one(Math.abs(v)); return s === '0.0' ? 'no change' : (v > 0 ? '+' : '−') + s; };
const pick = (id, k, on, text) => `<button data-${k}="${esc(id)}" aria-pressed="${on}">${esc(text)}</button>`;
function windowOf(lists) { // the days the graph covers
  const pts = lists.flat(); if (!pts.length) return null;
  const r = RANGES.find(r => r[0] === range) || RANGES[1], now = weekly() ? L.weekOf(L.num(L.today()), firstDay) : L.num(L.today()), back = weekly() ? L.weekOf(now - r[1], firstDay) : now - r[1];
  const lo = Math.min(...pts.map(p => p.x)), hi = Math.max(...pts.map(p => p.x));
  let a = r[1] ? Math.max(back, lo) : lo, b = r[1] ? Math.max(now, hi) : hi;
  if (!pts.some(p => p.x >= a && p.x <= b)) return { empty: true, words: r[2] };
  if (weekly()) { if (b - a < 21) a = b - 21; a -= 3; b += 3; } else if (b - a < 6) a = b - 6;
  return { a, b, words: r[2], full: !r[1] || lo > back };
}
const inside = (pts, w) => pts.filter(p => p.x >= w.a && p.x <= w.b);
function render() {
  if (!loaded) return;
  if (!who() && !isAll()) sel = people[0]?.id ?? null;
  const p = who(), all = isAll();
  $('field').classList.toggle('all', all);
  $('people').innerHTML = people.map(x => pick(x.id, 'p', x.id === sel, x.name)).join('') + (people.length > 1 ? pick('all', 'p', all, 'Compare') : '') + (people.length ? '<button data-new aria-label="Add a person">+ Add person</button>' : '');
  for (const b of $('units').children) b.setAttribute('aria-pressed', b.dataset.u === unit);
  fold(); $('hello').hidden = !!people.length; $('view').hidden = $('work').hidden = !people.length;
  if (!people.length) { $('hi').textContent = 'See where your weight is heading'; $('start').hidden = false; return; }
  $('ranges').innerHTML = RANGES.map(r => pick(r[0], 'r', r[0] === range, r[0])).join('');
  for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.m === mode);
  $('modes').hidden = !all; $('views').hidden = all; for (const b of $('views').children) b.setAttribute('aria-pressed', (b.dataset.v === 'week') === weekly()); $('edit').hidden = all; $('add').hidden = all; $('work').classList.toggle('one', all);
  $('wl').textContent = `Weight in ${unit}`; if (p) $('addh').textContent = `Add a weight for ${p.name}`;
  if (!dTouched) $('d').value = L.today(); $('d').max = L.today();
  all ? sayAll() : sayOne(p);
  draw();
}
function sayOne(p) {
  $('nbox').hidden = false; const log = logs[p.id] || [], used = plotted(p), wk = weekly(), pts = points(p), w = windowOf([pts]), last = pts.at(-1);
  let title = p.name, facts = [];
  if (last) {
    const seen = w.empty ? [] : inside(pts, w);
    if (seen.length > 1) {
      const c = seen.at(-1).t - seen[0].t, s = one(Math.abs(c));
      const span = w.full ? `since week ${weekNo(seen[0].x)}` : `in the last ${w.words}`;
      title = s === '0.0' ? `${p.name} is steady ${span}` : `${p.name} is ${c < 0 ? 'down' : 'up'} ${s} ${unit} ${span}`;
    }
    const e = used.at(-1), cur = wk ? last.y : L.conv(e.v, e.u, unit); facts.push([`${one(cur)} ${unit}`, `${wk ? 'average, ' : ''}week ${weekNo(wk ? last.x : L.num(e.d))}`]);
    const r = L.weekly(pts); if (r !== null) facts.push([Math.abs(r) < .05 ? 'Level' : `${signed(r)} ${unit}`, 'a week lately']);
    if (p.goal) { const g = cur - L.conv(p.goal, p.gu, unit); facts.push([`${one(Math.abs(g))} ${unit}`, Math.abs(g) < .05 ? 'from goal' : g > 0 ? 'above goal' : 'below goal']); }
  }
  $('title').textContent = title;
  $('facts').innerHTML = facts.map(f => `<span><b>${esc(f[0])}</b> ${esc(f[1])}</span>`).join('');
  $('logh').textContent = log.length ? `${log.length} ${log.length === 1 ? 'weight' : 'weights'}${used.length < log.length ? `, ${used.length} on the graph` : ''}` : 'Log';
  const rows = log.slice(showAll ? 0 : -20).reverse();
  const at = new Map(used.map((e, i) => [e, i]));
  $('log').innerHTML = rows.length ? rows.map(e => {
    const on = at.has(e), prev = used[at.get(e) - 1], v = L.conv(e.v, e.u, unit);
    return `<li${on ? '' : ' class="off"'}><button data-e="${esc(e.id)}" aria-label="Edit ${one(v)} ${unit} ${when(L.num(e.d))}"><span>${when(L.num(e.d))}</span><b>${one(v)} ${unit}</b><em>${!on ? e.k === 'd' ? 'daily' : 'off graph' : prev ? signed(v - L.conv(prev.v, prev.u, unit)) : 'first'}</em></button></li>`;
  }).join('') : `<li class="soft" style="padding-block:14px">Nothing logged for ${esc(p.name)} yet.</li>`;
  const ns = spans(p).reverse();
  $('notes').innerHTML = ns.length ? ns.map(n => `<li><button data-n="${esc(n.id)}"><span>${esc(n.t)}</span><em>${n.open ? `From week ${weekNo(n.a)}, still going` : weekNo(n.a) === weekNo(n.b) ? `Week ${weekNo(n.a)}` : `Weeks ${weekNo(n.a)} to ${weekNo(n.b)}`}</em></button></li>`).join('') : '<li class="soft" style="padding-block:12px">None yet. Tap the graph to add one.</li>';
  $('allrows').hidden = log.length <= 20; $('allrows').textContent = showAll ? 'Show the latest 20' : `Show all ${log.length}`;
}
function sayAll() {
  const list = people.map(p => ({ p, pts: points(p) })), w = windowOf(list.map(x => x.pts));
  const rows = list.map(x => { const s = w && !w.empty ? inside(x.pts, w) : []; return { ...x, c: s.length > 1 ? s.at(-1).t - s[0].t : null }; });
  $('title').textContent = mode === 'c' ? `Change in weight${w?.words ? `, last ${w.words}` : ''}` : `Everyone's weight${w?.words ? `, last ${w.words}` : ''}`;
  $('nbox').hidden = true; $('facts').innerHTML = `<span>${weekly() ? 'Weekly averages' : 'Trend lines'}, in ${unit}</span>`;
  $('logh').textContent = weekly() ? 'Latest weekly averages' : 'Latest weights'; $('allrows').hidden = true;
  $('log').innerHTML = rows.map(({ p, pts, c }) => `<li><button data-go="${esc(p.id)}"><span><i style="background:${ld(line[p.slot])}"></i>${esc(p.name)}</span><b>${pts.length ? one(pts.at(-1).y) + ' ' + unit : 'None yet'}</b><em>${c === null ? '' : signed(c)}</em></button></li>`).join('');
}

/* ---------- graph ---------- */
let hit = null; // what the pointer layer needs from the last draw
function draw() {
  const svg = $('svg'), W = svg.clientWidth, H = svg.clientHeight; hit = null; $('tip').hidden = true;
  if (!W || !people.length) return;
  const all = isAll(), chosen = all ? people : [who()];
  let set = chosen.map(p => ({ p, pts: points(p) })).filter(s => s.pts.length);
  const w = windowOf(set.map(s => s.pts)), none = $('none');
  none.hidden = !!w && !w.empty;
  if (!w) { none.innerHTML = `<b>The graph starts with the first weight</b><span>${all ? 'Pick a person to add one.' : 'Add one below, or upload a photo of a scale.'}</span>`; }
  else if (w.empty) none.innerHTML = `<b>No weights in the last ${w.words}</b><button data-r="All">Show all</button>`;
  if (!w || w.empty) { svg.innerHTML = [1, 2, 3, 4].map(i => `<path d="M0 ${H * i / 5}H${W}" stroke="var(--fline)"/>`).join(''); svg.setAttribute('aria-label', 'No weights to show'); return; }
  const change = all && mode === 'c';
  set = set.map(s => { const pts = inside(s.pts, w), base = change && pts.length ? pts[0].t : 0; return { ...s, pts: pts.map(q => ({ ...q, y: q.y - base, t: q.t - base })) }; }).filter(s => s.pts.length);
  const goal = !all && who().goal ? L.conv(who().goal, who().gu, unit) : null;
  const ys = set.flatMap(s => s.pts.flatMap(q => all ? [q.t] : [q.t, q.y])); if (change) ys.push(0);
  let lo = Math.min(...ys), hi = Math.max(...ys); const reach = Math.max(hi - lo, 4);
  let goalIn = goal !== null && goal > lo - reach * 1.2 && goal < hi + reach * 1.2; // a far-off goal would flatten the line
  if (goalIn) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
  const cap = !all && who().max ? L.conv(who().max, who().mu, unit) : null; if (cap) hi = Math.max(cap, lo + 1);
  if (hi - lo < 3) { const m = (hi + lo) / 2; lo = m - 1.5; hi = m + 1.5; }
  const st = L.step(hi - lo, H < 300 ? 4 : 5); lo = Math.floor((lo - st * .15) / st) * st; hi = cap || Math.ceil((hi + st * .15) / st) * st;
  const dec = st < 1 ? 1 : 0, lab = v => (change && v > 0 ? '+' : '') + v.toFixed(dec).replace(/^-/, '−');
  const left = 12 + 8 * Math.max(lab(lo).length, lab(hi).length), right = all ? Math.min(110, W * .26) : 14, inEffect = all ? [] : spans(who()), LANE = 32, bars = layBars(inEffect, w, left, W - right), lanes = all ? 0 : Math.max(1, ...bars.map(b => b.lane + 1)), top = 12 + lanes * LANE;
  const wk = weekly(), gap = (W - left - right) / (w.b - w.a) * 7, full = gap >= 64, need = full ? 56 : 30, every = [1, 2, 5, 10, 20, 50, 100, 200].find(n => n * gap >= need) || 500, bot = 30;
  const X = d => left + (d - w.a) / (w.b - w.a) * (W - left - right), Y = v => top + (hi - v) / (hi - lo) * (H - top - bot);
  let h = '';
  // Notes: a labelled bar at the top with its days shaded below. One still going ends in an arrow and grows with the graph.
  if (lanes && !inEffect.length) h += `<text x="${left}" y="20">Tap a point to change it, or add a note</text>`;
  for (const { n, x1, x2, y, tip, text, outside } of bars) {
    const wide = x2 - x1 - 2;
    h += `<rect x="${x1}" y="${y + 26}" width="${wide}" height="${H - bot - y - 26}" fill="#fff" opacity=".38"/><path d="M${x1} ${y + 26}V${H - bot}" stroke="var(--mark)" opacity=".6"/>`;
    h += `<path d="M${x1} ${y}h${wide - tip}l${tip} 13l${-tip} 13h${tip - wide}z" fill="#fff"/><text x="${outside ? x1 - 7 : x1 + 7}" y="${y + 18}" ${outside ? 'text-anchor="end"' : ''} style="fill:var(--fink);font-weight:600">${esc(text)}</text>`;
  }
  for (let i = 0; i <= (hi - lo) / st + 1e-6; i++) { const v = lo + i * st, y = Y(v); h += `<path d="M${left} ${y}H${W - right}" stroke="var(--fline)" ${change && Math.abs(v) < 1e-9 ? 'stroke-width="2.5"' : ''}/><text x="${left - 8}" y="${y + 5}" text-anchor="end">${lab(Math.abs(v) < 1e-9 ? 0 : v)}</text>`; }
  // Weeks are numbered along the bottom. A weekly point sits on its tick; in the daily view the ticks are where weeks start.
  const from1 = week1();
  for (let x = L.weekOf(Math.floor(w.b), firstDay); x >= w.a - 6; x -= 7) {
    const n = (x - from1) / 7 + 1, px = X(x), y = H - bot, l = Math.max(x, w.a), r = Math.min(x + 7, w.b), tx = wk ? px : X((l + r) / 2);
    if (n < 1) break;
    if (x >= w.a && (gap >= 4 || n % every === 0)) h += `<path d="M${px} ${y}v5" stroke="var(--fsoft)"/>`;
    if (n % every && !(n === 1 && (every - 1) * gap >= need)) continue;
    if (tx < (full ? left : 46) || tx > W - 10 || !wk && every === 1 && X(r) - X(l) < (full ? 54 : 18)) continue; // room for the word Week
    h += `<text x="${tx}" y="${H - 7}" text-anchor="middle">${full ? 'Week ' : ''}${n}</text>`;
  }
  if (!full) h += `<text x="0" y="${H - 7}">Week</text>`;
  if (goalIn) { const y = Y(goal), last = set[0].pts.at(-1), near = Math.abs(Y(set[0].pts[0].t) - (y - 12)) < 22; h += `<path d="M${left} ${y}H${W - right}" stroke="var(--mark)" stroke-width="1.5" stroke-dasharray="2 6" stroke-linecap="round"/><text x="${near ? W - right - 4 : left + 6}" y="${y - 7}" text-anchor="${near ? 'end' : 'start'}" style="fill:var(--fink);font-weight:600">Goal ${one(goal)}</text>`; }
  for (const s of set) {
    const c = all ? line[s.p.slot][0] : 'var(--mark)', path = s.pts.map((q, i) => (i ? 'L' : 'M') + X(q.x).toFixed(1) + ' ' + Y(q.t).toFixed(1)).join('');
    if (!all && !wk) h += s.pts.map(q => `<circle cx="${X(q.x).toFixed(1)}" cy="${Y(q.y).toFixed(1)}" r="${s.pts.length > 120 ? 2.5 : 4}" fill="var(--dot)" stroke="var(--mark)" stroke-width="1"/>`).join('');
    const twin = people.filter(q => q.slot === s.p.slot).indexOf(s.p) > 0; // same colour used twice: dash the later one
    h += `<path d="${path}" fill="none" style="stroke:${c}" stroke-width="${all ? 2.5 : 3.5}" stroke-linejoin="round" stroke-linecap="round" ${twin && all ? 'stroke-dasharray="7 6"' : ''}/>`;
    if (wk) h += s.pts.slice(0, -1).map(q => `<circle cx="${X(q.x).toFixed(1)}" cy="${Y(q.t).toFixed(1)}" r="${Math.max(1.4, Math.min(all ? 4 : 5.5, gap * .36)).toFixed(1)}" style="fill:var(--dot);stroke:${c}" stroke-width="${gap < 10 ? 0 : 1.5}"/>`).join('');
    if (wk && !all && gap >= 44) h += s.pts.map((q, i) => { const o = s.pts[i - 1], n = s.pts[i + 1], up = !(o && n ? q.t < (o.t + n.t) / 2 : o ? q.t < o.t : n && q.t < n.t); return `<text x="${X(q.x)}" y="${Y(q.t) + (up ? -13 : 24)}" text-anchor="middle" style="fill:var(--fink);font-weight:${n ? 600 : 700}">${one(q.y)}</text>`; }).join('');
    const e = s.pts.at(-1); h += `<circle cx="${X(e.x)}" cy="${Y(e.t)}" r="${all ? 5 : 8}" style="fill:var(--dot);stroke:${c}" stroke-width="2"/>`;
  }
  if (all) { // names at the line ends, nudged apart
    const ends = set.map(s => ({ s, y: Y(s.pts.at(-1).t), x: X(s.pts.at(-1).x) })).sort((a, b) => a.y - b.y);
    ends.forEach((e, i) => e.ly = Math.max(e.y, i ? ends[i - 1].ly + 18 : top + 6));
    for (let i = ends.length - 1, m = H - bot; i >= 0; i--) { ends[i].ly = Math.min(ends[i].ly, m); m = ends[i].ly - 18; }
    const max = Math.floor((right - 20) / 7.6);
    for (const e of ends) { const n = e.s.p.name, x = W - right; h += `<path d="M${e.x + 7} ${e.y}L${x + 8} ${e.ly}" style="stroke:${line[e.s.p.slot][0]}" stroke-width="1" opacity=".7"/><text x="${x + 12}" y="${e.ly + 5}" style="fill:var(--fink);font-weight:600">${esc(n.length > max ? n.slice(0, max - 1) + '…' : n)}</text>`; }
  }
  svg.innerHTML = h + '<g id="cross"></g>';
  svg.setAttribute('aria-label', all ? `Trend lines for ${set.map(s => s.p.name).join(', ')}` : `${$('title').textContent}. Use the left and right arrow keys to read each ${wk ? 'week' : 'day'}, and Enter to change one or add a note.`);
  hit = { bars, w, wk, inEffect, set, X, Y, W, H, left, right, top, bot, all, change, days: [...new Set(set.flatMap(s => s.pts.map(q => q.x)))].sort((a, b) => a - b), at: -1 };
}
// Places each note's bar in the first row where the bar and its label are clear of the others.
// A bar too short for its label, such as a note that has just started, gets the label on its left.
function layBars(list, w, left, right) {
  const X = d => left + (d - w.a) / (w.b - w.a) * (right - left), wk = weekly(), rows = [], out = [];
  for (const n of list) {
    n.l = wk ? L.weekOf(n.a, firstDay) - 3.5 : n.a - .5; n.r = wk ? L.weekOf(n.b, firstDay) + 3.5 : n.b + .5; // a weekly point stands for its whole week
    if (n.l >= w.b || (!n.open && n.r <= w.a)) continue;
    const x1 = X(Math.max(n.l, w.a)), x2 = Math.max(x1 + 6, n.open ? right : X(Math.min(n.r, w.b))), tip = n.open ? Math.min(9, (x2 - x1 - 2) / 2) : 0;
    const clip = room => { const k = Math.floor(room / 7.6); return n.t.length <= k ? n.t : k > 2 ? n.t.slice(0, k - 1).trimEnd() + '…' : ''; };
    const inner = clip(x2 - x1 - 14 - tip), outer = clip(x1 - 10), outside = inner !== n.t && outer.length > inner.length, text = outside ? outer : inner;
    const from = outside ? x1 - 12 - text.length * 7.6 : x1; let lane = rows.findIndex(r => r.every(([a, b]) => x2 <= a + 1 || from >= b - 1));
    if (lane < 0) lane = rows.push([]) - 1;
    rows[lane].push([from, x2]); out.push({ n, x1, x2, tip, text, outside, from, lane, y: lane * 32 });
  }
  return out;
}
function show(i) {
  if (!hit) return; hit.at = i = Math.max(0, Math.min(hit.days.length - 1, i));
  const x = hit.days[i], px = hit.X(x), tip = $('tip'); let dots = '', rows = '';
  for (const s of hit.set) {
    const k = s.pts.findIndex(q => q.x >= x); if (k < 0) continue; const q = s.pts[k], o = s.pts[k - 1]; if (q.x !== x && !o) continue;
    const t = q.x === x ? q.t : o.t + (q.t - o.t) * (x - o.x) / (q.x - o.x), c = hit.all ? line[s.p.slot][0] : 'var(--mark)';
    dots += `<circle cx="${px}" cy="${hit.Y(t)}" r="7" style="fill:var(--dot);stroke:${c}" stroke-width="2.5"/>`;
    rows += hit.all ? `<div><i style="background:${ld(line[s.p.slot])}"></i><b>${hit.change ? signed(t) : one(t)}</b> ${esc(s.p.name)}</div>` : `<div><b>${one(q.y)} ${unit}</b>${weekly() ? q.n > 1 ? ` average of ${q.n} readings` : '' : q.n > 1 ? ` average of ${q.n}` : ''}</div>${weekly() ? '' : `<div>Trend ${one(t)}</div>`}`;
  }
  $('cross').innerHTML = `<path d="M${px} ${hit.top}V${hit.H - hit.bot}" stroke="var(--mark)" opacity=".6"/>${dots}`;
  const on = hit.inEffect.filter(n => x >= n.l && (n.open || x <= n.r)).map(n => `<div class="in">${esc(n.t)}</div>`).join('');
  tip.innerHTML = rows + on + `<div class="soft" style="font-size:14px">${when(x)}</div>`; tip.hidden = false;
  tip.style.left = (px + 14 + tip.offsetWidth > hit.W ? Math.max(0, px - 14 - tip.offsetWidth) : px + 14) + 'px';
}
const hide = () => { $('tip').hidden = true; if ($('cross')) $('cross').innerHTML = ''; if (hit) hit.at = -1; };
const point = e => { if (!hit) return; const x = e.clientX - $('svg').getBoundingClientRect().left; let b = 0; hit.days.forEach((d, i) => { if (Math.abs(hit.X(d) - x) < Math.abs(hit.X(hit.days[b]) - x)) b = i; }); show(b); };
$('svg').addEventListener('pointermove', point); $('svg').addEventListener('pointerdown', point);
$('svg').addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); }); $('svg').addEventListener('blur', hide);
$('svg').addEventListener('keydown', e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k && hit) { e.preventDefault(); show(hit.at < 0 ? hit.days.length - 1 : hit.at + k); } else if (e.key === 'Enter' && hit && !hit.all && hit.at >= 0) { e.preventDefault(); picking ? tapped(hit.days[hit.at]) : spot(hit.days[hit.at]); } else if (e.key === 'Escape') { hide(); stopPicking(); } });
document.addEventListener('pointerdown', e => { if (!$('plot').contains(e.target)) hide(); });
// A tap on a note's bar opens it, and a tap on a point opens that point. A tap anywhere else adds a note there, or sets the
// end while one is being chosen.
$('svg').addEventListener('click', e => {
  if (!hit || hit.all) return;
  for (const d of ['dn', 'dq']) $(d).addEventListener('close', () => $('svg').blur(), { once: true }); // no focus ring on the graph after a tap
  const box = $('svg').getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  if (!picking) {
    const near = hit.bars.filter(b => y >= b.y - 3 && y < b.y + 29).map(b => ({ b, d: Math.max(b.from - x, x - b.x2, 0) })).sort((p, q) => p.d - q.d)[0];
    if (near && near.d < 20) return note(near.b.n);
    const p = hit.set[0].pts.map(q => ({ q, d: Math.hypot(hit.X(q.x) - x, hit.Y(q.y) - y) })).sort((a, b) => a.d - b.d)[0];
    if (p.d < 24) return spot(p.q.x);
  }
  tapped(hit.w.a + (x - hit.left) / (hit.W - hit.left - hit.right) * (hit.w.b - hit.w.a));
});
function tapped(at) { // at: a day on the graph's scale
  const today = L.num(L.today()), day = Math.min(today, hit.wk ? L.weekOf(Math.round(Math.max(at, hit.w.a) + 3), firstDay) : Math.round(Math.max(at, hit.w.a)));
  if (!picking) return note(null, day);
  const from = picking, end = L.iso(Math.min(today, hit.wk ? day + 6 : day)); // the whole of the week that was tapped
  if (end < from.d) return $('pick').firstChild.textContent = `Pick a point after week ${weekNo(L.num(from.d))}`;
  stopPicking(); setEnd(from, end);
}
const setEnd = (from, end) => undoable([{ note: true, id: from.id, from, to: { ...from, end } }], `${from.t} ends in week ${weekNo(L.num(end))}`);
let picking = null; // the note whose end is being chosen
function pickEnd(n) { picking = n; hide(); $('pick').firstChild.textContent = `Tap where “${n.t}” ended`; $('pick').hidden = false; $('plot').scrollIntoView({ block: 'nearest' }); }
function stopPicking() { picking = null; $('pick').hidden = true; }
$('pickx').onclick = stopPicking;
const graphSize = new ResizeObserver(draw); graphSize.observe($('plot'));

/* ---------- actions ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const s = b.dataset;
  if (s.p || s.go) { sel = s.p || s.go; showAll = false; stopPicking(); local.set('sel', sel); render(); [...$('people').children].find(x => x.dataset.p === sel)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (s.go) scrollTo({ top: 0 }); }
  else if (s.r) { range = s.r; local.set('range', range); render(); }
  else if (s.m) { mode = s.m; local.set('mode', mode); render(); }
  else if (s.v) { const p = who(); if (p) write([['p_' + p.id, { weekly: s.v === 'week' }]]); }
  else if (s.u) { if (!loaded) return; unit = s.u; render(); write([['prefs', { type: 'prefs', unit }]]); }
  else if ('new' in s || b.id === 'first') person(null);
  else if (s.e) entry(s.e);
  else if (s.n) note((notes[sel] || []).find(n => n.id === s.n));
  else if ('x' in s) b.closest('dialog').close();
});
$('toggle').onclick = () => { lean = !lean; local.set('lean', lean ? 'yes' : 'no'); fold(); draw(); };
$('edit').onclick = () => person(who());
$('allrows').onclick = () => { showAll = !showAll; render(); };
$('d').onchange = () => dTouched = true;
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dTouched) $('d').value = L.today(); });
const fail = (el, msg) => { $(el).textContent = msg || ''; $(el).hidden = !msg; };
const okDate = d => L.valid(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10)) && d <= L.today();
$('quick').onsubmit = e => {
  e.preventDefault(); const v = L.number($('w').value), d = dTouched && $('d').value ? $('d').value : L.today(), p = who();
  if (!v) { fail('err', `Enter a weight as a number, such as ${unit === 'lb' ? '182.4' : '82.7'}.`); return $('w').focus(); }
  if (!okDate(d)) return fail('err', 'Pick a date that is today or earlier.');
  fail('err'); $('w').value = ''; dTouched = false; $('w').blur();
  undoable([{ id: uid(), from: null, to: { pid: p.id, d, v, u: unit, at: Date.now() } }], `Saved ${one(v)} ${unit} for ${p.name}`);
};
/* person dialog */
$('cols').innerHTML = line.map((c, i) => `<label style="--c:${ld(c)}"><input type="radio" name="col" value="${i}" id="col${i}" aria-label="${hue[i]}"></label>`).join('');
function person(p) {
  if (!loaded) return; editP = p; armed = false; fail('perr');
  $('dph').textContent = p ? 'Edit profile' : 'Add a person'; $('pn').value = p ? p.name : ''; $('pgl').textContent = `Goal weight in ${unit} (optional)`;
  $('pg').value = p?.goal ? +one(L.conv(p.goal, p.gu, unit)) : ''; $('pml').textContent = `Top of the graph in ${unit} (optional)`; $('pm').value = p?.max ? +one(L.conv(p.max, p.mu, unit)) : ''; $('pdel').hidden = !p; $('pdel').textContent = 'Delete person';
  const used = people.map(x => x.slot), free = [0, 1, 2, 3, 4, 5, 6, 7].find(i => !used.includes(i)) ?? people.length % 8; $('col' + (p ? p.slot : free)).checked = true;
  $('dp').showModal(); if (!p) $('pn').focus();
}
$('dp').querySelector('form').onsubmit = e => {
  e.preventDefault(); const name = $('pn').value.trim(), g = $('pg').value.trim(), goal = g ? L.number(g) : null, m = $('pm').value.trim(), max = m ? L.number(m) : null, p = editP;
  if (!name) return fail('perr', 'Enter a name.'); if (g && !goal) return fail('perr', 'Enter the goal as a number, or leave it blank.'); if (m && !max) return fail('perr', 'Enter the top of the graph as a number, or leave it blank.');
  const slot = +document.querySelector('[name=col]:checked').value, id = p?.id || uid(); $('dp').close();
  if (!p) { sel = id; local.set('sel', id); }
  const same = p?.goal && goal === +one(L.conv(p.goal, p.gu, unit)); // don't re-round an untouched goal
  const sameMax = p?.max && max === +one(L.conv(p.max, p.mu, unit));
  write([['p_' + id, { type: 'person', name, slot, max: sameMax ? p.max : max, mu: sameMax ? p.mu : unit, goal: same ? p.goal : goal, gu: same ? p.gu : unit, made: p?.made || Date.now() }]]);
};
$('pdel').onclick = async () => {
  const p = editP, n = (logs[p.id] || []).length;
  if (!armed) { armed = true; $('pdel').textContent = n ? `Delete ${p.name} and ${n} ${n === 1 ? 'weight' : 'weights'}?` : `Delete ${p.name}?`; return; }
  const old = [...docs].filter(([id, x]) => id === 'p_' + p.id || (x.type === 'log' || x.type === 'notes') && x.pid === p.id).map(([id, x]) => [id, JSON.parse(JSON.stringify(x))]);
  $('dp').close(); if (await write(old.map(([id]) => [id, null]))) toast(`Deleted ${p.name}`, () => write(old));
};
/* edit one weight */
const options = v => people.map(p => `<option value="${esc(p.id)}" ${p.id === v ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
function entry(id) {
  editing = (logs[sel] || []).find(x => x.id === id); if (!editing) return; fail('eerr');
  $('evl').textContent = `Weight in ${editing.u}`; $('ev').value = editing.v; $('ed').value = editing.d; $('eo').checked = !!editing.k; $('ed').max = L.today(); $('ep').innerHTML = options(editing.pid); $('de').showModal();
}
$('de').querySelector('form').onsubmit = e => {
  e.preventDefault(); const v = L.number($('ev').value), d = $('ed').value, from = editing;
  if (!v) return fail('eerr', 'Enter the weight as a number.'); if (!d || !okDate(d)) return fail('eerr', 'Pick a date that is today or earlier.');
  $('de').close(); undoable([{ id: from.id, from, to: { ...from, v, d, pid: $('ep').value, k: $('eo').checked ? from.k || 'd' : null } }], 'Weight updated');
};
$('edel').onclick = () => { const from = editing; $('de').close(); undoable([{ id: from.id, from, to: null }], 'Weight deleted'); };
/* notes on the graph */
const CHIPS = ['Cut', 'Bulk', 'Recomp', 'Calorie change'];
$('chips').innerHTML = CHIPS.map(c => `<button type="button" data-c="${c}">${c}</button>`).join('');
const marks = () => { for (const b of $('chips').children) b.setAttribute('aria-pressed', $('nt').value.toLowerCase().startsWith(b.dataset.c.toLowerCase())); $('nh').textContent = $('nb').value ? 'Clear the last week to keep it going.' : 'With no end, it keeps highlighting new weeks until you tap it and choose one.'; };
$('chips').onclick = e => { const c = e.target.dataset.c; if (!c) return; const old = CHIPS.find(x => $('nt').value.toLowerCase().startsWith(x.toLowerCase())); $('nt').value = old ? c + $('nt').value.slice(old.length) : c; marks(); };
$('nt').oninput = $('nb').onchange = marks;
let startDay = 0; // the exact day behind the sheet's From week, kept unless that week is changed
// One point on the graph. It can stand for several weights, such as a week's daily ones. Changing or removing such a point
// keeps those weights in the log but off the graph, so none of them are lost.
let at = null;
function spot(x) {
  const p = who(), wk = weekly(), pts = points(p), i = pts.findIndex(q => q.x === x), q = pts[i]; if (!q) return note(null, x);
  const from = plotted(p).filter(e => (wk ? L.weekOf(L.num(e.d), firstDay) : L.num(e.d)) === x); at = { x, y: +one(q.y), from, p }; hide(); fail('qerr');
  $('qh').textContent = when(x); $('ql').textContent = `${q.n > 1 ? 'Average' : 'Weight'} in ${unit}`; $('qv').value = one(q.y);
  $('qs').hidden = $('qr').hidden = q.n < 2; $('qs').textContent = `This point averages ${q.n} weights. If you change or remove it, they stay in the list but come off the graph. To fix just one, tap it here:`;
  $('qr').innerHTML = q.n < 2 ? '' : from.map(e => `<li><button type="button" data-e="${esc(e.id)}"><span>${fmtD(L.num(e.d), { weekday: 'long' })}</span><b>${one(L.conv(e.v, e.u, unit))} ${unit}</b></button></li>`).join('');
  $('qa').disabled = !i; $('qb').disabled = i === pts.length - 1; $('qa').onclick = () => spot(pts[i - 1].x); $('qb').onclick = () => spot(pts[i + 1].x);
  if (!$('dq').open) $('dq').showModal();
}
$('qr').onclick = () => $('dq').close(); // the weight's own sheet opens next
$('qn').onclick = () => { $('dq').close(); note(null, at.x); };
const offGraph = e => ({ id: e.id, from: e, to: { ...e, k: 'd' } });
$('qdel').onclick = () => { const { x, from } = at; $('dq').close(); undoable(from.length > 1 ? from.map(offGraph) : [{ id: from[0].id, from: from[0], to: null }], `${when(x)} removed`); };
$('dq').querySelector('form').onsubmit = e => {
  e.preventDefault(); const v = L.number($('qv').value), { x, y, from, p } = at, last = from.at(-1);
  if (!v) return fail('qerr', 'Enter the weight as a number.'); if (v === y) return $('dq').close();
  if (p.max && L.conv(v, unit, 'lb') > L.conv(p.max, p.mu, 'lb') + .001) return fail('qerr', `That's above the top of the graph, ${+one(L.conv(p.max, p.mu, unit))} ${unit}. You can change the top in Edit profile.`);
  $('dq').close(); undoable(from.length > 1 ? [...from.map(offGraph), { id: uid(), from: null, to: { pid: p.id, d: last.d, v, u: unit, at: Date.now() } }] : [{ id: last.id, from: last, to: { ...last, v, u: unit } }], `${when(x)} is now ${one(v)} ${unit}`);
};
function note(n, day = L.num(L.today())) { // an existing note, or a new one starting on `day`
  editN = n; fail('nerr'); hide(); const wk = weekly(), at = n ? null : points(who()).find(q => q.x === day);
  $('dnh').textContent = n ? n.t : when(day); $('dnw').textContent = at ? `${one(at.y)} ${unit}${at.n > 1 ? ' average' : ''}` : ''; $('dnw').hidden = !at;
  $('nt').value = n ? n.t : ''; startDay = n ? L.num(n.d) : day; $('na').value = weekNo(startDay); $('nb').value = n?.end ? weekNo(L.num(n.end)) : ''; $('na').max = $('nb').max = weekNo(L.num(L.today())); $('ndel').hidden = $('nend').hidden = !n;
  const open = n ? [] : (notes[who().id] || []).filter(o => !o.end && L.num(o.d) < day); // ending a note where the next one starts
  $('going').hidden = !open.length; $('going').innerHTML = open.map(o => `<button type="button" data-stop="${esc(o.id)}">End “${esc(o.t)}” here</button>`).join('');
  $('going').onclick = e => { const o = open.find(o => o.id === e.target.dataset.stop); if (o) { $('dn').close(); setEnd(o, L.iso(Math.min(L.num(L.today()), wk ? day + 6 : day))); } };
  marks(); $('dn').showModal();
}
$('nadd').onclick = () => note(null);
$('nend').onclick = () => { $('dn').close(); pickEnd(editN); };
$('dn').querySelector('form').onsubmit = e => {
  e.preventDefault(); const t = $('nt').value.trim(), a = +$('na').value, b = $('nb').value.trim() === '' ? null : +$('nb').value, from = editN, now = weekNo(L.num(L.today()));
  const bad = n => !Number.isInteger(n) || n < 1 || n > now, day = n => week1() + (n - 1) * 7;
  if (!t) return fail('nerr', "Type what's going on, or tap one of the choices."); if (bad(a) || b !== null && bad(b) || $('nb').validity.badInput) return fail('nerr', `Use week numbers from 1 to ${now}, which is this week.`); if (b !== null && b < a) return fail('nerr', 'The last week is before the first one.');
  const d = L.iso(a === weekNo(startDay) ? startDay : day(a)), end = b === null ? null : from?.end && b === weekNo(L.num(from.end)) && from.end >= d ? from.end : L.iso(Math.min(L.num(L.today()), day(b) + 6));
  $('dn').close(); undoable([{ note: true, id: from?.id || uid(), from, to: { pid: from?.pid || who().id, d, end, t, at: from?.at || Date.now() } }], from ? 'Note updated' : 'Note added');
};
$('ndel').onclick = () => { const from = editN; $('dn').close(); undoable([{ note: true, id: from.id, from, to: null }], 'Note deleted'); };
/* pasted list or CSV */
$('paste').onclick = () => $('dt').showModal();
$('csvin').onclick = () => $('csvf').click();
$('csvf').onchange = async () => { const f = $('csvf').files[0]; $('csvf').value = ''; if (f) $('txt').value = (await f.text()).slice(0, 1e6); };
$('dt').querySelector('form').onsubmit = e => {
  e.preventDefault(); const { rows, skipped } = L.parseList($('txt').value, unit, L.today(), dayFirst);
  if (!rows.length) return toast('No weights found in that list.');
  $('dt').close();
  const wl = rows.every(r => !r.dated) && L.weeklyLog(rows.map(r => r.v), L.today(), firstDay);
  if (wl) {
    const odd = rows.filter((r, i) => wl.rows[i].role === 'n').map(r => r.v);
    return startReview(byWeek(rows, wl), `This looks like a weekly log: ${wl.alone} single weights and ${wl.averages} written averages go on the graph, one a week, counting back from this week. The daily weights are kept off the graph.${odd.length ? ` Left out ${odd.length} ${odd.length === 1 ? 'number' : 'numbers'} too far off to be a weight: ${odd.slice(0, 20).join(', ')}.` : ''}`, 'list');
  }
  startReview(rows.map(r => ({ v: r.v, u: r.u, d: r.d, note: r.dated ? '' : 'No date given, so this one is counted back from today' })), [`Found ${rows.length} ${rows.length === 1 ? 'weight' : 'weights'}.`, skipped ? `Skipped ${skipped} ${skipped === 1 ? 'line' : 'lines'} without a weight.` : ''].join(' '), 'list');
};
const byWeek = (rows, wl) => rows.map((r, i) => ({ ...r, ...wl.rows[i] })).filter(r => r.role !== 'n')
  .map(r => ({ v: r.v, u: r.u, d: r.d, log: true, k: r.role === 'd' ? 'd' : null, note: { d: 'Daily weight, off the graph', a: `Average for the week of ${short(r.w)}`, w: `Weight for the week of ${short(r.w)}` }[r.role] }));
/* photos */
const getReader = () => reader ||= (async () => { const s = await window.claude?.use('sample'); const l = s && await s.limits().catch(() => null); return l?.images ? { s, l: l.images } : null; })().catch(() => null);
$('photo').onclick = () => $('files').click();
$('files').onchange = async () => {
  const files = [...$('files').files].slice(0, 30), more = $('files').files.length - files.length; $('files').value = ''; if (!files.length) return;
  const rows = files.map(f => ({ file: f, url: URL.createObjectURL(f), v: '', u: unit, d: '', state: 'wait', note: 'Waiting to be read' }));
  startReview(rows, '', 'photo'); const mine = review; mine.over = more; mine.left = files.length;
  for (const r of rows) { r.taken = L.exifDay(await r.file.slice(0, 262144).arrayBuffer().catch(() => new ArrayBuffer(0))); r.d = r.taken || dayOf(r.file.lastModified); }
  const ai = await getReader();
  if (review !== mine) return;
  if (!ai) { rows.forEach(r => { r.state = 'ready'; r.note = phone ? "Photos can't be read right now, so type the weight" : "Claude can't read photos here, so type the weight"; }); mine.left = 0; return drawReview(); }
  let stop = null, next = 0; const queue = [...rows]; // rows grows when a photo holds several weights
  const worker = async () => { while (next < queue.length && review === mine) { const r = queue[next++]; if (r.gone); else if (stop) { r.state = 'ready'; r.note = stop; r.bad = true; } else { r.note = 'Reading…'; drawReview(); stop = await read(ai, r, mine) || stop; } mine.left--; if (review === mine) drawReview(); } };
  await Promise.all([worker(), worker()]);
};
const dayOf = ms => { const t = new Date(ms || Date.now()), d = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; return d > L.today() ? L.today() : d; };
async function jpeg(file) { // for formats Claude doesn't take, such as HEIC, where the browser can open them
  const im = new Image(), url = URL.createObjectURL(file); im.src = url;
  try { await im.decode(); const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = im.naturalWidth * k; c.height = im.naturalHeight * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); }
  finally { URL.revokeObjectURL(url); }
}
// Reads one photo into row r (and extra rows if it shows several weights). Returns a message when the rest should stop.
async function read(ai, r, mine) {
  const prompt = `This photo was uploaded to a weight log. It should show one or more body weight readings: a bathroom scale's display, a screenshot of another app, or a written or printed log.
Read only the weights that are actually shown. Never guess a weight from how a person looks. Ignore calories, diet notes, body fat, BMI, other measurements, times, battery levels and goals. On a segment display look carefully for the decimal point. Convert stones and pounds to pounds.
Today is ${L.today()}. Give a date only if one is written next to the reading; for a date with no year use the latest one that isn't in the future.${dayFirst ? ' Numeric dates are day first.' : ' Numeric dates are month first.'}
kind is "scale" for a scale's display showing one weigh-in, or "log" for a written or printed log, list, table, chart or app history. Read every dated weight in a log, not a sample.
Reply with only JSON: {"kind":"scale","readings":[{"value":182.4,"unit":"lb","date":"2026-01-31","role":null}],"sure":true}
unit is "lb", "kg" or null if not shown. List readings in the order written. date is null if not shown. role is "daily" for a daily weight in a week that also has a written average, "average" for that average, and null otherwise. Leave out a written change from the week before. Set sure to false if any digit is hard to read. If there is no weight, readings is [].`;
  r.state = 'ready';
  try {
    const okType = ai.l.mediaTypes.includes(r.file.type) && r.file.size <= ai.l.maxInputBytes, img = okType ? r.file : await jpeg(r.file).catch(() => null);
    if (!img) { r.note = "This photo couldn't be opened"; r.bad = true; return; }
    const a = await ai.s.json(prompt, { images: img, signal: mine.stop.signal });
    const got = (Array.isArray(a?.readings) ? a.readings : []).map(x => ({ v: L.number(x?.value), u: x?.unit === 'kg' ? 'kg' : x?.unit === 'lb' ? 'lb' : null, d: /^\d{4}-\d\d-\d\d$/.test(x?.date) && okDate(x.date) ? x.date : null, role: x?.role })).filter(x => x.v);
    if (!got.length) { r.note = 'No weight found in this photo. Type it in, or remove it'; r.bad = true; return; }
    const wl = got.length > 5 && got.every(x => !x.d) && L.weeklyLog(got.map(x => x.v), L.today(), firstDay), avgs = got.some(x => x.role === 'average');
    if (wl) got.forEach((x, i) => { x.d = wl.rows[i].d; x.role = { d: 'daily', n: 'daily' }[wl.rows[i].role]; x.week = true; });
    const isLog = a.kind === 'log' || got.length > 1;
    const extra = got.map((x, i) => {
      const t = i ? { url: r.url, taken: r.taken, d: r.d, state: 'ready' } : r; t.log = isLog; t.k = x.role === 'daily' && (wl || avgs) ? 'd' : null; t.v = x.v; t.u = x.u || unit; t.bad = a.sure === false;
      t.note = [a.sure === false ? 'Hard to read, so check the number.' : '', x.u ? '' : `No unit shown, so using ${unit}.`, t.k ? 'Daily weight, off the graph.' : '', x.week ? 'Week counted back from this week, so check it.' : x.d ? 'Date read from the photo.' : r.taken ? 'Date the photo was taken.' : 'No date in the photo, so check it.'].filter(Boolean).join(' ');
      if (x.d) t.d = x.d; return t;
    }).slice(1);
    mine.rows.splice(mine.rows.indexOf(r) + 1, 0, ...extra);
  } catch (e) {
    if (e?.code === 'cancelled') return; r.bad = true;
    const m = { not_granted: "Claude wasn't allowed to read photos, so type the weight", sampling_disabled: "Claude isn't available on this account, so type the weight", rate_limited: 'Claude is at its limit for now, so type the weight or try later', session_expired: 'Sign in again to read photos' }[e?.code];
    r.note = m || "This photo couldn't be read, so type the weight"; return m;
  }
}
/* check-before-saving dialog, shared by photos and lists */
function startReview(rows, msg, kind) {
  $('rx').checked = false;
  review = { rows, msg, kind, week: kind === 'list' && rows.some(r => r.log), stop: new AbortController(), left: 0 }; $('rp').innerHTML = options(who()?.id); offerReplace(); $('dr').showModal(); drawReview();
}
const known = r => !$('rx').checked && (logs[$('rp').value] || []).some(e => e.d === r.d && Math.abs(L.conv(e.v, e.u, 'kg') - L.conv(L.number(r.v) || 0, r.u, 'kg')) < .03);
// An undated log is dated by counting back, so pasting it again later can shift its weeks. Offer to swap the old copy for the
// new one. Only weights that are in both, and old side notes, are swapped out: anything typed in since then stays.
function oldCopy() {
  const seen = {}; for (const r of review.rows) seen[r.v] = (seen[r.v] || 0) + 1;
  return (logs[$('rp').value] || []).filter(e => e.k === 'n' || seen[e.v]-- > 0);
}
function offerReplace() {
  const all = logs[$('rp').value] || [], old = oldCopy(), show = !!review.week && all.length > 9 && old.length > all.length * .5;
  $('rxl').hidden = !show; $('rx').checked = show; $('rxl').lastChild.textContent = `Replace the ${old.length} matching weights saved earlier, since this looks like the same log`;
}
function drawReview() { // adds and removes rows but leaves a field alone while it has focus
  if (!review) return; const { rows } = review, box = $('rl');
  for (const el of [...box.children]) if (!rows.includes(el.row)) el.remove();
  rows.forEach((r, i) => {
    let el = r.el;
    if (!el) {
      el = r.el = document.createElement('div'); el.row = r; el.className = 'rv' + (r.url ? '' : ' t');
      el.innerHTML = `${r.url ? '<img alt="">' : ''}<input class="vl" inputmode="decimal" autocomplete="off" aria-label="Weight"><select class="un" aria-label="Unit"><option>lb</option><option>kg</option></select><input class="dt" type="date" aria-label="Date"><button type="button" class="x" aria-label="Remove">×</button><p></p>`;
      const [v, u, d] = ['.vl', '.un', '.dt'].map(q => el.querySelector(q)); d.max = L.today();
      if (r.url) { const im = el.querySelector('img'); im.onerror = () => { im.outerHTML = '<div class="ph"></div>'; }; im.src = r.url; }
      v.oninput = () => { r.v = v.value; count(); }; u.onchange = () => { r.u = u.value; count(); }; d.onchange = () => { r.d = d.value; count(); };
      el.querySelector('.x').onclick = () => { r.gone = true; rows.splice(rows.indexOf(r), 1); rows.length || review.left ? drawReview() : $('dr').close(); };
    }
    const set = (q, v) => { const f = el.querySelector(q); if (document.activeElement !== f && f.value !== String(v)) f.value = v; f.disabled = r.state === 'wait'; };
    set('.vl', r.v); set('.un', r.u); set('.dt', r.d);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
  });
  count();
}
const goodRow = r => r.state !== 'wait' && L.number(r.v) && r.d && okDate(r.d);
function count() {
  const { rows, kind, left, over } = review; let n = 0;
  for (const r of rows) {
    const p = r.el?.querySelector('p'); if (!p) continue; const dup = goodRow(r) && known(r); if (goodRow(r) && !dup) n++;
    p.textContent = dup ? "Already in the log, so it won't be saved again" : r.d && !okDate(r.d) ? 'Pick a date that is today or earlier' : r.note || ''; p.hidden = !p.textContent; p.classList.toggle('no', !!r.bad && !goodRow(r) || !!r.bad && !dup);
  }
  $('rs').textContent = kind === 'photo' ? (left ? `${phone ? 'Reading' : 'Claude is reading'} your photos, ${left} to go.` : 'Check each number against its photo.' + (rows.some(r => r.log) ? ' The graph will show the average for each week.' : '')) + (over > 0 ? ` Only the first 30 were added; upload the other ${over} next.` : '') : review.msg;
  $('rsave').textContent = `Save ${n} ${n === 1 ? 'weight' : 'weights'}`; $('rsave').disabled = !n || left > 0;
}
$('rp').onchange = () => { offerReplace(); count(); }; $('rx').onchange = count;
$('dr').querySelector('form').onsubmit = e => {
  e.preventDefault(); if ($('rsave').disabled) return; const pid = $('rp').value, p = people.find(x => x.id === pid), at = Date.now();
  const fresh = review.rows.filter(r => goodRow(r) && !known(r)), toWeeks = fresh.some(r => r.log) && !p.weekly;
  const list = fresh.map((r, i) => ({ id: uid(), from: null, to: { pid, d: r.d, v: L.number(r.v), u: r.u, at: at + i, k: r.k || null } }));
  const saved = $('rsave').textContent.slice(5);
  if ($('rx').checked) list.push(...oldCopy().map(from => ({ id: from.id, from, to: null })));
  if (review.kind === 'list') $('txt').value = ''; sel = pid; $('dr').close();
  (async () => { // weights from a photographed log switch that person's graph to weekly averages
    if (!await change(list)) return;
    if (toWeeks) await write([['p_' + pid, { weekly: true }]]);
    toast(`Saved ${saved} for ${p.name}`, async () => { await change(list.map(c => ({ ...c, from: c.to, to: c.from }))); if (toWeeks) write([['p_' + pid, { weekly: false }]]); });
  })();
};
$('dr').onclose = () => { if (!review) return; review.stop.abort(); new Set(review.rows.map(r => r.url).filter(Boolean)).forEach(u => URL.revokeObjectURL(u)); review = null; $('rl').textContent = ''; render(); };
/* export */
(async () => {
  const dl = await window.claude?.use('downloads'); if (!dl) return; $('csv').hidden = false;
  $('csv').onclick = () => {
    const q = s => `"${(/^[=+\-@\t]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"`;
    dl.save({ filename: 'weights.csv', data: 'person,date,weight,unit,on_graph,note\n' + people.flatMap(p => { const on = new Set(plotted(p)); return (logs[p.id] || []).map(e => [q(p.name), e.d, e.v, e.u, on.has(e) ? 'yes' : 'no', ''].join()).concat(spans(p).map(n => [q(p.name), n.d, '', '', '', q(n.t)].join())); }).join('\n') }).catch(e => { if (!/declin|cancel|denied|granted/i.test(e?.code)) toast("The file couldn't be saved."); });
  };
})().catch(() => { });
$('dial').innerHTML = Array.from({ length: 25 }, (_, i) => `<path d="M210 ${i % 4 ? 74 : 78}V68" transform="rotate(${i * 11 - 132} 210 126)" stroke="#33363b" stroke-width="${i % 4 ? 1.5 : 3}"/>`).join('');

/* backup: everyone's weights, notes and settings as one file or one piece of text. The phone app can take it back in. */
const backup = () => {
  const keep = {}; for (const [id, x] of docs) if (/^(p|y|t)_|^prefs$/.test(id)) keep[id] = x.e ? { ...x, e: Object.fromEntries(Object.entries(x.e).filter(([, v]) => v)) } : x;
  return JSON.stringify({ app: 'weight-trends', v: 1, saved: L.today(), docs: keep });
};
$('bup').onclick = () => {
  const n = people.reduce((t, p) => t + (logs[p.id] || []).length, 0); fail('berr');
  $('bsay').textContent = `${people.length} ${people.length === 1 ? 'person' : 'people'} and ${n} ${n === 1 ? 'weight' : 'weights'}, with every note and setting. ${phone ? "Your log is kept only on this phone, so save a backup now and then. Deleting the app's icon deletes the log." : 'Open it in the phone app with Restore a backup.'}`;
  $('db').showModal();
};
$('bcopy').onclick = async () => { try { await navigator.clipboard.writeText(backup()); $('db').close(); toast(phone ? 'Backup copied. Paste it somewhere safe.' : 'Copied. Now open the phone app and tap Restore a backup.'); } catch { fail('berr', "It couldn't be copied. Try saving it as a file."); } };
$('bfile').onclick = async () => {
  const dl = await window.claude?.use('downloads').catch(() => null); if (!dl) return fail('berr', "Files can't be saved here. Try copying it.");
  try { await dl.save({ filename: `weight-trends-${L.today()}.json`, data: backup() }); $('db').close(); } catch (e) { if (!/declin|cancel|denied|granted/i.test(e?.code)) fail('berr', "The file couldn't be saved. Try copying it."); }
};
for (const id of ['restore', 'restore1']) $(id).onclick = () => { fail('oerr'); $('otxt').value = ''; $('do').showModal(); };
$('ofile').onclick = () => $('ofiles').click();
$('ofiles').onchange = async () => { const f = $('ofiles').files[0]; $('ofiles').value = ''; if (f) restore(await f.text().catch(() => '')); };
$('do').querySelector('form').onsubmit = e => { e.preventDefault(); restore($('otxt').value); };
async function restore(text) { // adds the backup to what is already here, so nothing on the phone is lost
  let b; try { b = JSON.parse(text.trim()); } catch { }
  const is = x => x && typeof x === 'object' && !Array.isArray(x), ids = b?.app === 'weight-trends' && is(b.docs) ? Object.keys(b.docs).filter(id => /^(p|y|t)_[\w-]+$|^prefs$/.test(id) && is(b.docs[id])) : [];
  if (!ids.some(id => id.startsWith('p_'))) return fail('oerr', text.trim() ? "That isn't a whole Weight trends backup. Copy or save it again." : 'Paste the backup, or open its file.');
  if (!await write(ids.map(id => [id, b.docs[id]]))) return;
  $('do').close(); const n = people.reduce((t, p) => t + (logs[p.id] || []).length, 0); toast(`Restored. The log now has ${people.length} ${people.length === 1 ? 'person' : 'people'} and ${n} weights.`);
}

/* keep unsent typing through an update of the page */
const boot = d => { if (d?.w) $('w').value = d.w; if (d?.txt) $('txt').value = d.txt; if (d?.d) { $('d').value = d.d; dTouched = true; } if (d?.sel) sel = d.sel; open(); };
window.claude?.hot?.snapshot?.(() => ({ w: $('w').value, txt: $('txt').value, d: dTouched ? $('d').value : '', sel }));
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data);
}
