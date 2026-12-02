/* evx.js: extra features for seasonal events (Awards predictions, Trivia, Best of, Resolutions, Secret Santa).
   All data lives inside the event itself in event.x, so nothing new is needed in META or PIECES.
   Used by api (index.js): see the 6 small edits in api-edits.txt. */

const BEST_SLOTS = [
  { k: "tv", label: "Top 5 movies or shows of 2026, ranked", n: 5 },
  { k: "bk", label: "Top 3 books of 2026", n: 3 },
  { k: "gm", label: "Top 3 games of 2026", n: 3 },
  { k: "song", label: "The song or album you played the most", n: 1 },
  { k: "over", label: "Your most overrated pick of 2026", n: 1 },
  { k: "under", label: "The underrated pick everyone should check out", n: 1 },
  { k: "more", label: "One thing from 2026 you want more of in 2027", n: 1 }
];
const SEASON = ["horror", "valentines", "pride", "womens", "cozy", "spring", "summer", "fall", "custom"];
const gTypes = kind => kind === "horror" ? ["post", "question", "rate", "poll", "thisthat", "list"] : ["post", "question", "rate", "poll", "thisthat", "ballot", "list"];
const SS_CATS = ["Movie", "Show", "Book", "Game", "Song or album", "Anime", "Other"];
const wantsOf = m => m.wants || (m.likes ? [{ c: "Other", t: m.likes }] : []);
const EV_RATE = { horror: "🎃", valentines: "🧡", pride: "🌈", womens: "🩷", cozy: "❄️", spring: "🌸", summer: "☀️", fall: "🍂" };
const rv = a => (typeof a === "number" ? { n: a, t: "" } : a);
const X = k => (k.x && typeof k.x === "object" ? k.x : (k.x = {}));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const titleOf = s => norm(String(s).split(/\s[-–—]\s|—|–/)[0]);
const fuzz = s => norm(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, "").replace(/^(the|a|an) /, "").trim();
const accOf = q => q.acc || (q.opts ? [q.opts[q.ans]] : []);
const isRight = (q, t) => t !== undefined && t !== null && fuzz(t) !== "" && accOf(q).some(a => fuzz(a) === fuzz(t));
/* plain-text summary of what one member did in an event, used for sharing on Home and on their profile */
function summ(k, uid) {
  const x = X(k), L = [];
  if (k.kind === "predictions") {
    const p = (x.pp || {})[uid] || {};
    (x.cats || []).forEach(c => {
      const a = p[c.id]; if (a === undefined) return;
      const t = typeof a === "number" ? c.opts[a] : a, w = c.win >= 0 && c.win !== undefined ? c.opts[c.win] : c.winO;
      L.push(c.name + ": " + t + (w ? (norm(w) === norm(t) ? " ✅" : " ❌") : ""));
    });
  }
  if (k.kind === "trivia") {
    const a = (x.ta || {})[uid] || {}, qs = (x.qs || []).filter(q => a[q.id] !== undefined);
    if (qs.length) L.push("Score: " + qs.filter(q => isRight(q, a[q.id])).length + "/" + (x.qs || []).length);
    qs.forEach(q => L.push(q.q + " " + a[q.id] + (isRight(q, a[q.id]) ? " ✅" : " ❌")));
  }
  if (k.kind === "bestof") {
    const e = (x.bo || {})[uid] || {};
    BEST_SLOTS.forEach(s => { const a = (e[s.k] || []).filter(Boolean); if (a.length) L.push(s.label + ": " + a.join("; ")); });
  }
  if (k.kind === "resolutions") ((x.rs || {})[uid] || []).forEach(i => L.push((i.done ? "✅ " : "⬜ ") + i.t));
  if (SEASON.includes(k.kind)) {
    (x.gi || []).filter(g => !g.draft).forEach(g => {
      const r = ((x.gr || {})[g.id] || {})[uid];
      if (g.type === "rate" && r) L.push(g.q + " " + (EV_RATE[k.kind] || "🍊").repeat(rv(r).n) + (rv(r).t ? " " + rv(r).t : ""));
      if (["poll", "thisthat", "ballot"].includes(g.type) && r !== undefined) L.push(g.q + ": " + g.opts[r]);
      if (g.type === "question" && r) L.push(g.q + ": " + r);
      if (g.type === "list") { const m = ((x.gl || {})[g.id] || []).filter(z => z.by === uid).map(z => z.t); if (m.length) L.push(g.q + ": " + m.join(", ")); }
    });
  }
  return L;
}
const top = (obj, n, f) => Object.entries(obj).map(([id, v]) => ({ id, v: f(v) })).sort((a, b) => b.v - a.v).slice(0, n);

/* what each member is allowed to see: never raw data like other people's answers, picks or matches */
export function evView(k, uid, admin) {
  const x = X(k), on = ["predictions", "trivia", "bestof", "resolutions", "secretsanta", "wrapped"].includes(k.kind);
  const v = { kind: k.kind, on: on || SEASON.includes(k.kind), closed: !!x.closed };
  if (!v.on) return v;
  if (k.kind === "predictions") {
    const cats = x.cats || [], pp = x.pp || {};
    const pickOf = (u, c) => { const a = pp[u] && pp[u][c.id]; return a === undefined ? "" : typeof a === "number" ? norm(c.opts[a]) : norm(a); };
    const winOf = c => c.win >= 0 && c.win !== undefined ? norm(c.opts[c.win]) : c.winO ? norm(c.winO) : "";
    v.cats = cats.map(c => {
      const counts = c.opts.map(() => 0), oth = {};
      Object.values(pp).forEach(p => { const a = p && p[c.id]; if (typeof a === "number" && counts[a] !== undefined) counts[a]++; else if (typeof a === "string" && a) { const key = norm(a); oth[key] = oth[key] || { t: a, n: 0 }; oth[key].n++; } });
      const mineRaw = uid && pp[uid] ? pp[uid][c.id] : undefined;
      return { id: c.id, name: c.name, opts: c.opts, win: c.win === undefined ? -1 : c.win, winO: c.winO || "", mine: typeof mineRaw === "number" ? mineRaw : -1, mineO: typeof mineRaw === "string" ? mineRaw : "", counts, others: Object.values(oth).sort((a, b) => b.n - a.n).slice(0, 8) };
    });
    const score = {};
    Object.keys(pp).forEach(u => { score[u] = cats.filter(c => winOf(c) && pickOf(u, c) === winOf(c)).length; });
    v.board = top(score, 10, s => s).filter(r => r.v > 0 || cats.some(c => winOf(c))).map(r => ({ id: r.id, n: r.v }));
    v.players = Object.keys(pp).length; v.myScore = uid ? score[uid] || 0 : 0;
    if (admin) v.src = cats.map(c => c.name + ": " + c.opts.join(" | ")).join("\n");
  }
  if (k.kind === "trivia") {
    const qs = x.qs || [], ta = x.ta || {};
    v.qs = qs.map(q => {
      const t = uid && ta[uid] && ta[uid][q.id] !== undefined ? String(ta[uid][q.id]) : null, done = t !== null;
      return { id: q.id, q: q.q, mine: t, ok: done ? isRight(q, t) : null, ans: (done || x.closed || admin) ? accOf(q)[0] : "" };
    });
    const score = {};
    Object.keys(ta).forEach(u => { score[u] = qs.filter(q => isRight(q, ta[u][q.id])).length; });
    v.board = top(score, 10, s => s).map(r => ({ id: r.id, n: r.v }));
    v.players = Object.keys(ta).length; v.myScore = uid ? score[uid] || 0 : 0; v.total = qs.length;
    if (admin) v.src = qs.map(q => [q.q, ...accOf(q)].join(" | ")).join("\n");
  }
  if (k.kind === "bestof") {
    const bo = x.bo || {};
    v.slots = BEST_SLOTS.map(s => ({ k: s.k, label: s.label, n: s.n, mine: uid && bo[uid] && bo[uid][s.k] ? bo[uid][s.k] : [] }));
    v.players = Object.keys(bo).length;
    if (x.closed || admin) {
      v.tally = BEST_SLOTS.map(s => {
        const c = {}, show = {};
        Object.values(bo).forEach(e => (e[s.k] || []).forEach(t => { const key = titleOf(t); if (!key) return; c[key] = (c[key] || 0) + 1; if (!show[key]) show[key] = String(t).split(/\s[-–—]\s|—|–/)[0].trim(); }));
        return { k: s.k, label: s.label, top: Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key, n]) => ({ t: show[key], n })) };
      });
    }
  }
  if (k.kind === "resolutions") {
    const rs = x.rs || {}, all = Object.values(rs);
    v.mine = uid && rs[uid] ? rs[uid] : [];
    v.shared = !!(uid && x.rsh && x.rsh[uid]);
    v.cards = Object.keys(x.rsh || {}).filter(u => x.rsh[u] && rs[u]).map(u => ({ id: u, items: rs[u] }));
    v.players = all.length; v.total = all.reduce((n, l) => n + l.length, 0); v.done = all.reduce((n, l) => n + l.filter(i => i.done).length, 0);
  }
  if (SEASON.includes(k.kind)) {
    const gr = x.gr || {}, gl = x.gl || {};
    v.types = gTypes(k.kind);
    v.items = (x.gi || []).filter(g => admin || !g.draft).map(g => {
      const r = gr[g.id] || {}, vals = Object.entries(r);
      const o = { draft: !!g.draft, id: g.id, type: g.type, q: g.q, body: g.body || "", opts: g.opts || [], mine: uid && r[uid] !== undefined ? r[uid] : -1 };
      if (g.type === "question") { o.ans = vals.slice(-30).map(([u, t]) => ({ id: u, t })); o.mine = uid && r[uid] ? r[uid] : ""; }
      if (g.type === "rate") { o.n = vals.length; o.avg = vals.length ? vals.reduce((s, [, a]) => s + rv(a).n, 0) / vals.length : 0; o.mine = uid && r[uid] ? rv(r[uid]) : null; o.revs = vals.slice(-20).map(([u, a]) => ({ id: u, n: rv(a).n, t: rv(a).t || "" })); }
      if (["poll", "thisthat", "ballot"].includes(g.type)) {
        const c = (g.opts || []).map(() => 0); vals.forEach(([, i]) => { if (c[i] !== undefined) c[i]++; });
        o.total = vals.length; if (g.type !== "ballot" || x.closed || admin) o.counts = c;
      }
      if (g.type === "list") o.entries = (gl[g.id] || []).map(e => ({ id: e.id, by: e.by, t: e.t, own: e.by === uid }));
      return o;
    });
  }
  if (k.kind === "secretsanta") {
    const s = x.ss || {}, joined = s.joined || {}, me = uid ? joined[uid] : null;
    v.cats = SS_CATS;
    v.joined = Object.keys(joined).length; v.matched = !!s.matched; v.revealed = !!s.revealed;
    v.me = me ? { wants: wantsOf(me), never: me.never } : null;
    if (uid && s.matched && me) {
      const to = s.pairs && s.pairs[uid], r = to && joined[to];
      v.to = r ? { id: to, wants: wantsOf(r), never: r.never } : null;
      v.gift = s.gifts && s.gifts[uid] ? s.gifts[uid] : null;
      const from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === uid);
      const got = from && s.gifts && s.gifts[from];
      if (got && v.gift) v.got = { c: got.c, t: got.t, why: got.why, from: s.revealed ? from : "" };
      else if (got) v.waiting = true;
      if (v.gift) { const ag = (s.agifts || []).find(a => a.id === (s.mix || {})[uid]); v.bonus = ag ? { c: ag.c, t: ag.t, why: ag.why } : null; }
      v.thanks = s.thanks && s.thanks[uid] ? s.thanks[uid] : "";
      if (s.revealed && from) v.santa = from;
    }
    const sh = s.share || {}; v.shares = [];
    Object.keys(sh).forEach(u => {
      const f = sh[u], m = joined[u]; if (!f || !m) return;
      const o = { id: u }, from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === u), got = from && s.gifts && s.gifts[from], mine = s.gifts && s.gifts[u];
      if (f.wish) o.wish = wantsOf(m);
      if (f.got && got && mine) o.got = { c: got.c, t: got.t, why: got.why, from: s.revealed ? from : "" };
      if (f.thanks && s.thanks && s.thanks[u]) o.thanks = s.thanks[u];
      if (f.sent && s.revealed && mine) o.sent = { c: mine.c, t: mine.t, why: mine.why };
      if (Object.keys(o).length > 1) v.shares.push(o);
    });
    v.myShare = uid && sh[uid] ? sh[uid] : {};
    if (admin) { v.gifts = Object.keys(s.gifts || {}).length; v.thanksN = Object.keys(s.thanks || {}).length; v.agifts = s.agifts || []; v.mixed = Object.keys(s.mix || {}).length; }
  }
  if (k.kind === "wrapped") {
    v.pub = Object.keys(x.sh || {}).map(u => ({ id: u, y: x.sh[u] }));
    v.myY = uid && x.sh && x.sh[uid] ? x.sh[uid] : 0;
  } else if (k.kind !== "secretsanta") {
    const flags = (k.kind === "resolutions" ? x.rsh : x.sh) || {};
    v.pub = Object.keys(flags).filter(u => flags[u]).map(u => ({ id: u, lines: summ(k, u) })).filter(p => p.lines.length);
    v.canShare = !!(uid && summ(k, uid).length);
    if (k.kind !== "resolutions") v.shared = !!(uid && flags[uid]);
  }
  return v;
}

/* everything a member or admin can DO. Returns nothing; throws through bad() on mistakes. */
export function evAct({ k, op, d, uid, admin, bad, id8, clip, blocked }) {
  const x = X(k);
  if (op === "close") { if (!admin) bad("Admins only"); x.closed = !x.closed; return; }
  const live = (k.status !== "draft" && k.status !== "archived");
  if (!live && !admin) bad("This event is not open");
  const member = () => { if (!uid) bad("Log in first"); };
  const open = () => { if (x.closed) bad("This is closed"); };
  if (op === "share" && k.kind === "wrapped") {
    member();
    const y = parseInt(d.y, 10);
    if (!(y >= 2000 && y <= 2100)) bad("Pick a year");
    x.sh = x.sh || {}; if (x.sh[uid] === y) delete x.sh[uid]; else x.sh[uid] = y;
    return;
  }
  if (op === "share" && k.kind !== "secretsanta") {
    member();
    if (!summ(k, uid).length) bad("Join in first, then you can share");
    const key = k.kind === "resolutions" ? "rsh" : "sh"; x[key] = x[key] || {};
    if (x[key][uid]) delete x[key][uid]; else x[key][uid] = 1;
    return;
  }

  /* ---- Awards predictions ---- */
  if (k.kind === "predictions") {
    if (op === "pcats") {
      if (!admin) bad("Admins only");
      const old = x.cats || [], lines = String(d.text || "").split("\n").map(l => l.trim()).filter(Boolean);
      if (lines.length > 5) bad("Up to 5 categories");
      x.cats = lines.map(l => {
        const i = l.indexOf(":"); if (i < 1) bad("Each line needs a category, a colon and the nominees: Best Picture: A | B | C");
        const name = clip(l.slice(0, i), 60), opts = l.slice(i + 1).split("|").map(o => clip(o, 60)).filter(Boolean).slice(0, 10);
        if (opts.length < 2) bad("'" + name + "' needs at least 2 nominees");
        const o = old.find(c => c.name === name);
        const same = o && o.opts.join("|") === opts.join("|");
      return { id: o ? o.id : id8(), name, opts, ...(same && o.win !== undefined ? { win: o.win } : {}), ...(o && o.winO ? { winO: o.winO } : {}) };
      });
      return;
    }
    if (op === "pwin") {
      if (!admin) bad("Admins only");
      const c = (x.cats || []).find(z => z.id === d.c) || bad("Category not found");
      if (d.o !== undefined && String(d.o).trim()) { c.winO = clip(d.o, 60); delete c.win; return; }
      const i = parseInt(d.i, 10);
      if (!(i >= 0 && i < c.opts.length)) bad("Pick a nominee");
      delete c.winO; if (c.win === i) delete c.win; else c.win = i;
      return;
    }
    if (op === "pclear") { if (!admin) bad("Admins only"); const c = (x.cats || []).find(z => z.id === d.c) || bad("Category not found"); delete c.win; delete c.winO; return; }
    if (op === "ppick") {
      member(); open();
      const c = (x.cats || []).find(z => z.id === d.c) || bad("Category not found");
      if (c.win !== undefined || c.winO) bad("This category already has a winner");
      x.pp = x.pp || {}; const p = x.pp[uid] || (x.pp[uid] = {});
      const typed = d.o !== undefined ? clip(d.o, 60) : "";
      if (d.o !== undefined) { if (!typed) bad("Type your pick first"); p[c.id] = typed; return; }
      const i = parseInt(d.i, 10);
      if (!(i >= 0 && i < c.opts.length)) bad("Pick a nominee");
      if (p[c.id] === i) delete p[c.id]; else p[c.id] = i;
      return;
    }
  }

  /* ---- Trivia night ---- */
  if (k.kind === "trivia") {
    if (op === "tqs") {
      if (!admin) bad("Admins only");
      const old = x.qs || [], lines = String(d.text || "").split("\n").map(l => l.trim()).filter(Boolean);
      if (lines.length > 10) bad("Up to 10 questions");
      x.qs = lines.map(l => {
        const p = l.split("|").map(s => clip(s, 100)).filter(Boolean);
        if (p.length < 2 || p.length > 6) bad("Each line: question | answer | other accepted answer (optional, up to 4). Problem line: " + clip(l, 40));
        const o = old.find(q => q.q === p[0]);
        return { id: o ? o.id : id8(), q: p[0], acc: p.slice(1) };
      });
      return;
    }
    if (op === "tans") {
      member(); open();
      const q = (x.qs || []).find(z => z.id === d.q) || bad("Question not found"), t = clip(d.t, 100);
      if (!t) bad("Type your answer first");
      x.ta = x.ta || {}; const a = x.ta[uid] || (x.ta[uid] = {});
      if (a[q.id] !== undefined) bad("You already answered this one");
      a[q.id] = t;
      return;
    }
  }

  /* ---- Best of ---- */
  if (k.kind === "bestof" && op === "bsave") {
    member(); open();
    const e = {}; let any = false;
    BEST_SLOTS.forEach(s => {
      const a = (d.e && Array.isArray(d.e[s.k]) ? d.e[s.k] : []).slice(0, s.n).map(t => clip(t, 160));
      if (a.some(Boolean)) any = true;
      e[s.k] = a;
    });
    if (!any) bad("Fill in at least one pick first");
    x.bo = x.bo || {}; x.bo[uid] = e;
    return;
  }

  /* ---- New Year resolutions ---- */
  if (k.kind === "resolutions") {
    if (op === "rsave") {
      member(); open();
      const items = (Array.isArray(d.items) ? d.items : []).map(t => clip(t, 100)).filter(Boolean).slice(0, 12);
      if (!items.length) bad("Write at least one resolution");
      x.rs = x.rs || {}; const old = x.rs[uid] || [];
      x.rs[uid] = items.map(t => ({ t, done: !!(old.find(o => o.t === t) || {}).done }));
      return;
    }
    if (op === "rshare") {
      member();
      if (!(x.rs && x.rs[uid])) bad("Write your resolutions first");
      x.rsh = x.rsh || {}; if (x.rsh[uid]) delete x.rsh[uid]; else x.rsh[uid] = 1;
      return;
    }
    if (op === "rtick") {
      member();
      const l = (x.rs && x.rs[uid]) || bad("Write your resolutions first"), i = parseInt(d.i, 10);
      if (!l[i]) bad("Resolution not found");
      l[i].done = !l[i].done;
      return;
    }
  }

  /* ---- Seasonal events (Horror, Valentines, Pride, Women's, seasons, Other) ---- */
  if (SEASON.includes(k.kind)) {
    x.gi = x.gi || []; x.gr = x.gr || {}; x.gl = x.gl || {};
    const item = () => { const g = x.gi.find(z => z.id === d.g); return (g && (!g.draft || admin)) ? g : bad("Item not found"); };
    if (op === "gadd") {
      if (!admin) bad("Admins only");
      const type = String(d.type || ""), q = clip(d.q, 160);
      if (!gTypes(k.kind).includes(type)) bad("That type is not available here");
      if (!q) bad("Write the post, question or title first");
      if (x.gi.length >= 30) bad("Up to 30 items");
      const opts = String(d.o || "").split("\n").map(l => clip(l, 80)).filter(Boolean).slice(0, 8);
      if ((type === "poll" || type === "ballot") && opts.length < 2) bad("Add at least 2 choices, one per line");
      if (type === "thisthat" && opts.length !== 2) bad("This or that needs exactly 2 choices, one per line");
      x.gi.unshift({ id: id8(), type, q, ...(d.draft ? { draft: true } : {}), body: clip(d.b, 600), opts: ["poll", "thisthat", "ballot"].includes(type) ? opts : [], ts: Date.now() });
      return;
    }
    if (op === "gpub") { if (!admin) bad("Admins only"); const g = item(); if (g.draft) delete g.draft; else g.draft = true; return; }
    if (op === "gdel") { if (!admin) bad("Admins only"); item(); x.gi = x.gi.filter(g => g.id !== d.g); delete x.gr[d.g]; delete x.gl[d.g]; return; }
    if (op === "gans") {
      member(); open();
      const g = item(), r = x.gr[g.id] || (x.gr[g.id] = {});
      if (g.type === "question") { const t = clip(d.t, 500); if (!t) bad("Write your answer first"); r[uid] = t; return; }
      if (g.type === "rate") { const n = parseInt(d.n, 10); if (n === 0) { delete r[uid]; return; } if (!(n >= 1 && n <= 5)) bad("Pick 1 to 5"); r[uid] = { n, t: clip(d.t, 300) }; return; }
      if (["poll", "thisthat", "ballot"].includes(g.type)) { const i = parseInt(d.i, 10); if (!(i >= 0 && i < g.opts.length)) bad("Pick a choice"); if (r[uid] === i) delete r[uid]; else r[uid] = i; return; }
      bad("Nothing to answer here");
    }
    if (op === "gladd") {
      member(); open();
      const g = item(); if (g.type !== "list") bad("Not a shared list");
      const t = clip(d.t, 120); if (!t) bad("Write your entry first");
      const l = x.gl[g.id] || (x.gl[g.id] = []);
      if (l.length >= 100) bad("This list is full");
      if (l.filter(e => e.by === uid).length >= 10) bad("Up to 10 entries each");
      l.push({ id: id8(), by: uid, t, ts: Date.now() });
      return;
    }
    if (op === "gldel") {
      member();
      const g = item(), l = x.gl[g.id] || [], e = l.find(z => z.id === d.e);
      if (!e) bad("Entry not found");
      if (e.by !== uid && !admin) bad("Only the person who added it can remove it");
      x.gl[g.id] = l.filter(z => z.id !== d.e);
      return;
    }
  }

  /* ---- Secret Santa ---- */
  if (k.kind === "secretsanta") {
    const s = x.ss || (x.ss = { joined: {}, pairs: {}, gifts: {}, thanks: {}, matched: false, revealed: false });
    if (op === "ssjoin") {
      member(); open();
      if (s.matched) bad("Matching already happened, so new people cannot join");
      const wants = (Array.isArray(d.wants) ? d.wants : []).slice(0, 3).map(w => ({ c: SS_CATS.includes(w && w.c) ? w.c : "Other", t: clip(w && w.t, 120) })).filter(w => w.t);
      if (!wants.length) bad("Tell your Santa at least one thing you would like to receive");
      s.joined[uid] = { wants, never: clip(d.never, 200), ts: Date.now() };
      return;
    }
    if (op === "ssleave") {
      member();
      if (s.matched) bad("Matching already happened");
      delete s.joined[uid];
      return;
    }
    if (op === "ssmatch") {
      if (!admin) bad("Admins only");
      const ids = Object.keys(s.joined);
      if (ids.length < 3) bad("You need at least 3 people to match");
      let best = null;
      for (let t = 0; t < 60 && !best; t++) {
        const a = shuffle(ids), pairs = {};
        a.forEach((g, i) => { pairs[g] = a[(i + 1) % a.length]; });
        if (!a.some(g => blocked(g, pairs[g]))) best = pairs;
      }
      if (!best) bad("Could not find a match that avoids blocked people. Try again.");
      s.pairs = best; s.matched = true; s.gifts = {}; s.thanks = {}; s.mix = {}; s.revealed = false;
      return;
    }
    if (op === "ssreset") {
      if (!admin) bad("Admins only");
      s.pairs = {}; s.matched = false; s.gifts = {}; s.thanks = {}; s.mix = {}; s.revealed = false;
      return;
    }
    if (op === "ssgift") {
      member(); open();
      if (!s.matched || !s.pairs[uid]) bad("You have no match yet");
      const c = SS_CATS.includes(d.c) ? d.c : "Other", t = clip(d.t, 160), why = clip(d.why, 300);
      if (!t) bad("Write what you recommend first");
      if (!why) bad("Add a message on why you picked it");
      s.gifts[uid] = { c, t, why, ts: Date.now() };
      return;
    }
    if (op === "ssthanks") {
      member();
      const from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === uid);
      if (!from || !s.gifts[from] || !s.gifts[uid]) bad("You can open your gift after you send yours");
      const t = clip(d.t, 400);
      if (!t) bad("Write what you thought first");
      s.thanks[uid] = t;
      return;
    }
    if (op === "sshare") {
      member();
      const kk = String(d.k || ""), me = s.joined[uid];
      if (!["wish", "got", "thanks", "sent"].includes(kk)) bad("Nothing to share");
      if (!me) bad("Join Secret Santa first");
      const from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === uid);
      if (kk === "got" && !(from && s.gifts[from] && s.gifts[uid])) bad("Open your gift first");
      if (kk === "thanks" && !s.thanks[uid]) bad("Write your thoughts first");
      if (kk === "sent" && !(s.revealed && s.gifts[uid])) bad("You can share this after the reveal");
      s.share = s.share || {}; const f = s.share[uid] || (s.share[uid] = {});
      if (f[kk]) delete f[kk]; else f[kk] = 1;
      return;
    }
    if (op === "ssadd") {
      if (!admin) bad("Admins only");
      s.agifts = s.agifts || [];
      if (s.agifts.length >= 10) bad("Up to 10 team gifts");
      const c = SS_CATS.includes(d.c) ? d.c : "Other", t = clip(d.t, 160), why = clip(d.why, 300);
      if (!t) bad("Write the recommendation first");
      s.agifts.push({ id: id8(), c, t, why });
      return;
    }
    if (op === "ssdel") {
      if (!admin) bad("Admins only");
      s.agifts = (s.agifts || []).filter(a => a.id !== d.a); s.mix = {};
      return;
    }
    if (op === "ssmix") {
      if (!admin) bad("Admins only");
      const g = s.agifts || [], ids = shuffle(Object.keys(s.joined));
      if (!g.length) bad("Add at least one team gift first");
      if (!ids.length) bad("Nobody has joined yet");
      s.mix = {}; shuffle(g).slice(0, ids.length).forEach((a, i) => { s.mix[ids[i]] = a.id; });
      return;
    }
    if (op === "ssreveal") {
      if (!admin) bad("Admins only");
      if (!s.matched) bad("Match everyone first");
      s.revealed = !s.revealed;
      return;
    }
  }
  bad("That is not available for this event");
}

/* when someone deletes their account: remove them from every event */
export function evPurge(db, id) {
  (db.events || []).forEach(k => {
    const x = k.x; if (!x) return;
    if (x.pp) delete x.pp[id]; if (x.ta) delete x.ta[id]; if (x.bo) delete x.bo[id]; if (x.rs) delete x.rs[id]; if (x.rsh) delete x.rsh[id]; if (x.sh) delete x.sh[id];
    Object.values(x.gr || {}).forEach(r => { delete r[id]; });
    Object.keys(x.gl || {}).forEach(g => { x.gl[g] = x.gl[g].filter(e => e.by !== id); });
    const s = x.ss; if (s) {
      delete s.joined[id]; delete s.gifts[id]; delete s.thanks[id]; if (s.mix) delete s.mix[id]; if (s.share) delete s.share[id];
      if (s.matched && (s.pairs[id] || Object.values(s.pairs).includes(id))) { s.pairs = {}; s.matched = false; s.gifts = {}; s.thanks = {}; s.mix = {}; s.revealed = false; }
    }
  });
}

/* the one function the api calls for the "evact" action */
export function evCase({ db, d, uid, admin, bad, id8, clip, blockedSet }) {
  const k = db.events.find(z => z.id === d.id) || bad("Event not found");
  if (!k.x) k.x = {};
  evAct({ k, op: String(d.op || ""), d, uid, admin, bad, id8, clip, blocked: (a, b) => blockedSet(db, a).has(b) });
}
