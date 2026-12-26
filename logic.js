// Pure helpers: dates, units, list parsing, photo dates and the trend line. No DOM here.
const L = (() => {
  const DAY = 864e5, LB = 0.45359237;
  const p2 = n => String(n).padStart(2, '0');
  const today = () => { const t = new Date(); return `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`; };
  const num = d => Date.UTC(+d.slice(0, 4), d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY; // day number
  const iso = n => new Date(n * DAY).toISOString().slice(0, 10); // n is already a UTC day number
  const conv = (v, from, to) => from === to ? v : to === 'kg' ? v * LB : v / LB;
  const valid = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return y > 1900 && y < 2200 && t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? iso(t / DAY) : null; };
  // A typed number, accepting "82,4" as well as "82.4"
  const number = s => { const t = String(s).trim().replace(/\s*(lbs?|kgs?)\.?$/i, '').replace(',', '.'); return /^\d+(\.\d*)?$|^\.\d+$/.test(t) && +t > 0 && +t <= 1500 ? +t : null; };

  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  const mName = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  function noYear(m, d, now) { const y = +now.slice(0, 4), a = valid(y, m, d); return a && a > now ? valid(y - 1, m, d) : a || valid(y - 1, m, d); }
  // Finds a date in a line; returns [iso, rest of line] or null
  function findDate(s, now, dayFirst) {
    let m, r;
    const cut = () => s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
    const yr = y => y.length === 2 ? 2000 + +y : +y;
    if (m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/)) r = valid(+m[1], +m[2], +m[3]);
    else if (m = s.match(new RegExp(`\\b${mName}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'i'))) { const k = MON.indexOf(m[1].toLowerCase()) + 1; r = m[3] ? valid(+m[3], k, +m[2]) : noYear(k, +m[2], now); }
    else if (m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${mName}(?:,?[\\s-]+(\\d{4})\\b)?`, 'i'))) { const k = MON.indexOf(m[2].toLowerCase()) + 1; r = m[3] ? valid(+m[3], k, +m[1]) : noYear(k, +m[1], now); }
    else if (m = s.match(/\b(\d{1,2})([/-]|\.(?=\d{1,2}\.))(\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?!\d)/)) {
      let a = +m[1], b = +m[3]; // a = month, b = day after this
      if (dayFirst || m[2] === '.') [a, b] = [b, a];
      if (a > 12 && b <= 12) [a, b] = [b, a];
      r = m[4] ? valid(yr(m[4]), a, b) : noYear(a, b, now);
    }
    return r ? [r, cut()] : null;
  }
  // A line of a log without its calorie and body numbers ("2,400 cal", "body fat 18%"), so they aren't taken for weights
  const CAL = 'calories|calorie|kcals?|cals?|deficit|surplus|tdee|maintenance', NUM = '[+\\-−~]?\\s?\\d[\\d,]*(?:\\.\\d+)?';
  const BODY = 'body\\s?fat|bf|fat|waist|hips?|chest|neck|thighs?|arms?|biceps?|muscle(?:\\s?mass)?|lean\\s?mass|bmi|body\\s?water';
  function onlyWeights(line) {
    let rest = line, m;
    const drop = () => { rest = rest.slice(0, m.index) + ' | ' + rest.slice(m.index + m[0].length); };
    const calLike = s => { const v = +s.replace(/[^\d.]/g, ''); return /^[+\-−]/.test(s.trim()) || v >= 500 || (v >= 50 && v % 10 === 0); };
    for (let n = 0; n < 6; n++) { // number then word, or word then number, whichever number looks like calories
      const a = rest.match(new RegExp(`(?<![\\d.,/])(${NUM})\\s*(?:${CAL})\\b`, 'i'));
      const b = rest.match(new RegExp(`\\b(?:${CAL})\\b(?:\\s*(?:intake|to|at|of|is|now|was|:|=))*\\s*(${NUM})(?![\\d/])`, 'i'));
      m = a && calLike(a[1]) ? a : b && calLike(b[1]) ? b : null;
      if (!m) break; drop();
    }
    for (let n = 0; n < 6; n++) {
      m = rest.match(new RegExp(`\\b(?:${BODY})\\b(?:\\s*(?:is|at|of|:|=))*\\s*\\d+(?:\\.\\d+)?\\s*(?:%|cm|in(?:ches)?\\b|"|lbs?\\b|kg\\b)?`, 'i'))
        || rest.match(new RegExp(`\\d+(?:\\.\\d+)?\\s*(?:%|cm\\b|in(?:ches)?\\b|")\\s*(?:${BODY})?(?![a-z])`, 'i'));
      if (!m) break; drop();
    }
    return rest;
  }
  // Text (pasted list or CSV) to [{d, v, u, dated}] plus a count of lines that held no weight
  function parseList(text, unit, now, dayFirst) {
    const out = []; let skipped = 0, head = null, cols = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/"/g, ' ').trim();
      if (!line) continue;
      const cells = raw.split(/[,;\t]/).map(c => c.replace(/"/g, '').trim());
      if (!out.length && !/\d/.test(line) && cells.length > 1) cols = cells.map(c => /cal|intake|fat|waist|muscle|bmi/i.test(c)); // columns that aren't weights
      if (!/\d/.test(line)) { // a header can name the unit
        if (!out.length) head = /\bkgs?\b|kilo/i.test(line) ? 'kg' : /\blbs?\b|pound/i.test(line) ? 'lb' : head; else skipped++;
        continue;
      }
      const bare = cols?.includes(true) && cells.length === cols.length ? cells.filter((c, k) => !cols[k]).join(' , ') : onlyWeights(line);
      const f = findDate(bare, now, dayFirst);
      const rest = (f ? f[1] : bare).replace(/(?:\bT|\b)\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*([ap]\.?m\.?)?(Z|\s*[+-]\d{2}:?\d{2})?/gi, ' ');
      const found = [...rest.matchAll(/(?<![\d.])(\d+,\d{1,2}(?![\d.,])|\d+(?:\.\d+)?)\s*(kgs?|lbs?|pounds?|kilos?)?/gi)]
        .map(m => ({ v: +m[1].replace(',', '.'), u: m[2] ? (/^k/i.test(m[2]) ? 'kg' : 'lb') : head || unit })).filter(x => x.v > 0 && x.v <= 1500);
      if (!found.length) { skipped++; continue; }
      for (const x of f ? found.slice(0, 1) : found) out.push({ ...x, d: f ? f[0] : null, dated: !!f });
    }
    const bare = out.filter(x => !x.d), n = num(now);
    bare.forEach((x, i) => x.d = iso(n - (bare.length - 1 - i)));
    return { rows: out, skipped };
  }
  // DateTimeOriginal (or DateTime) from a JPEG's EXIF block, as an ISO day
  function exifDay(buf) {
    try {
      const v = new DataView(buf); if (v.getUint16(0) !== 0xFFD8) return null;
      let o = 2;
      while (o + 4 < v.byteLength && v.getUint8(o) === 0xFF) {
        const tag = v.getUint16(o), len = v.getUint16(o + 2);
        if (tag === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
          const t = o + 10, le = v.getUint16(t) === 0x4949, u2 = p => v.getUint16(t + p, le), u4 = p => v.getUint32(t + p, le);
          const read = (ifd, want) => { for (let i = 0, n = u2(ifd); i < n; i++) { const e = ifd + 2 + i * 12; if (u2(e) === want) return u4(e + 8); } return 0; };
          const sub = read(u4(4), 0x8769), at = (sub && (read(sub, 0x9003) || read(sub, 0x9004))) || read(u4(4), 0x132);
          if (!at) return null;
          let s = ''; for (let i = 0; i < 10; i++) s += String.fromCharCode(v.getUint8(t + at + i));
          const m = s.match(/^(\d{4}):(\d{2}):(\d{2})$/); return m ? valid(+m[1], +m[2], +m[3]) : null;
        }
        if (tag === 0xFFDA) break;
        o += 2 + len;
      }
    } catch { }
    return null;
  }
  // Entries (oldest first) to one point per day: x day, y average weight, n readings, t trend.
  // The trend is an exponential average with a 7 day time constant, so gaps in the log are weighted by real time.
  function series(entries, unit) {
    const days = new Map();
    for (const e of entries) { const k = num(e.d), v = conv(e.v, e.u, unit); const c = days.get(k); c ? (c.s += v, c.n++) : days.set(k, { x: k, s: v, n: 1 }); }
    const pts = [...days.values()].sort((a, b) => a.x - b.x).map(p => ({ x: p.x, y: p.s / p.n, n: p.n }));
    pts.forEach((p, i) => { const q = pts[i - 1]; p.t = q ? q.t + (p.y - q.t) * (1 - Math.exp(-(p.x - q.x) / 7)) : p.y; });
    return pts;
  }
  // First day of the week holding day n. first: 0 Sunday to 6 Saturday
  const weekOf = (n, first) => n - (((n + 4 - first) % 7) + 7) % 7;
  // Entries to one point per calendar week: x its first day, y and t the average of every reading in it, n readings
  function weeks(entries, unit, first) {
    const m = new Map();
    for (const e of entries) { const k = weekOf(num(e.d), first), v = conv(e.v, e.u, unit), c = m.get(k); c ? (c.s += v, c.n++) : m.set(k, { s: v, n: 1 }); }
    return [...m].sort((a, b) => a[0] - b[0]).map(([x, c]) => ({ x, y: c.s / c.n, t: c.s / c.n, n: c.n }));
  }
  // An undated log kept as one weight a week, then as about 7 daily weights followed by their written average.
  // Returns a role per number: 'w' a week's weight, 'a' a written average, 'd' a daily weight, 'n' not a weight (a side note
  // such as a change of 1.5 or a calorie count), plus the count of averages found. Picks the cheapest split where averages match.
  function roles(vals) {
    const out = vals.map(() => 'w'), P = [];
    vals.forEach((v, i) => {
      const near = vals.slice(Math.max(0, i - 10), i + 11).filter(x => x > 40).sort((a, b) => a - b), m = near[near.length >> 1];
      m && Math.abs(v - m) <= m * .15 ? P.push(i) : out[i] = 'n';
    });
    const N = P.length, x = P.map(i => vals[i]), best = Array(N + 1).fill(Infinity), move = Array(N + 1).fill(null);
    best[N] = 0;
    for (let i = N - 1; i >= 0; i--) { // best way to read x[i..] once daily weights have begun
      best[i] = 4 + best[i + 1]; move[i] = ['w', 1];
      if (N - i <= 7 && best[i] > (N - i) * .5) { best[i] = (N - i) * .5; move[i] = ['d', N - i]; } // a week still under way
      for (let k = 5; k <= 7; k++) for (let g = 0; g < 3 && i + k + g < N; g++) { // g: extra numbers between the days and their average
        const at = i + k + g, err = Math.abs(x.slice(i, i + k).reduce((s, v) => s + v, 0) / k - x[at]);
        if (err > (g ? .05 : .8)) continue;
        const noted = err > .11 && out[P[at] + 1] === 'n' && vals[P[at] + 1] < 10; // the week's change is often written after its average
        const c = err * 3 + (err > .11 ? 2.5 : 0) - (noted ? 1.5 : 0) + g * 3 + (7 - k) * .5 + best[at + 1];
        if (c < best[i]) { best[i] = c; move[i] = ['g', k + g, err + g]; }
      }
    }
    let start = N, low = N; // numbers before start stand alone, at a cost of 1 each
    for (let i = 0; i < N; i++) if (move[i][0] === 'g' && move[i][2] <= .11 && i + best[i] < low) { low = i + best[i]; start = i; }
    let averages = 0;
    for (let i = start; i < N;) {
      const [t, k] = move[i];
      if (t === 'g') { for (let j = 0; j < k; j++) out[P[i + j]] = 'd'; out[P[i + k]] = 'a'; averages++; i += k + 1; }
      else { for (let j = 0; j < k; j++) out[P[i + j]] = t; i += k; }
    }
    return { roles: out, averages };
  }
  // Sorts such a log into weeks, counting back from this week. Null when it doesn't look like one.
  function weeklyLog(vals, now, first) {
    const { roles: r, averages } = roles(vals), alone = r.filter(x => x === 'w').length;
    if (!averages || (averages < 2 && alone)) return null;
    return { averages, alone, rows: layout(r, now, first) };
  }
  function layout(r, now, first) {
    const today = num(now), closes = x => x === 'w' || x === 'a', out = r.map(role => ({ role }));
    let last = -1; r.forEach((x, i) => { if (closes(x)) last = i; });
    let week = weekOf(today, first) - (r.slice(last + 1).includes('d') ? 7 : 0);
    for (let i = r.length - 1; i > last; i--) out[i].w = weekOf(today, first);
    for (let i = last, open = false; i >= 0; i--) { if (closes(r[i])) { if (open) week -= 7; open = true; } out[i].w = week; }
    let day = 0, w = null;
    for (const o of out) { if (o.w !== w) { w = o.w; day = 0; } o.d = iso(Math.min(today, o.w + (o.role === 'd' ? Math.min(6, day++) : 0))); }
    return out;
  }
  // Notes, oldest first, with the days they cover: to their own end, or up to `last` while still going
  const periods = (notes, last) => notes.map(n => ({ ...n, a: num(n.d), b: n.end ? num(n.end) : Math.max(last, num(n.d)), open: !n.end })).sort((p, q) => p.a - q.a || p.at - q.at);
  // Weekly rate from a straight-line fit over the last 28 days of the log; null when there is too little to go on
  function weekly(pts) {
    if (!pts.length) return null;
    const p = pts.filter(q => q.x > pts.at(-1).x - 28), n = p.length;
    if (n < 3 || p.at(-1).x - p[0].x < 7) return null;
    const mx = p.reduce((s, q) => s + q.x, 0) / n, my = p.reduce((s, q) => s + q.y, 0) / n;
    return 7 * p.reduce((s, q) => s + (q.x - mx) * (q.y - my), 0) / p.reduce((s, q) => s + (q.x - mx) ** 2, 0);
  }
  const step = (span, n) => { const r = span / n, m = 10 ** Math.floor(Math.log10(r)); return [1, 2, 5, 10].find(k => k * m >= r) * m; };
  return { DAY, today, num, iso, conv, number, parseList, exifDay, series, roles, weeklyLog, layout, periods, weekOf, weeks, weekly, step, valid };
})();
if (typeof module !== 'undefined') module.exports = L;
