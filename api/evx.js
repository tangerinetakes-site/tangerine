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
const X = k => (k.x && typeof k.x === "object" ? k.x : (k.x = {}));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const titleOf = s => norm(String(s).split(/\s[-–—]\s|—|–/)[0]);
const top = (obj, n, f) => Object.entries(obj).map(([id, v]) => ({ id, v: f(v) })).sort((a, b) => b.v - a.v).slice(0, n);

/* what each member is allowed to see: never raw data like other people's answers, picks or matches */
export function evView(k, uid, admin) {
  const x = X(k), on = ["predictions", "trivia", "bestof", "resolutions", "secretsanta"].includes(k.kind);
  const v = { kind: k.kind, on, closed: !!x.closed };
  if (!on) return v;
  if (k.kind === "predictions") {
    const cats = x.cats || [], pp = x.pp || {};
    v.cats = cats.map(c => {
      const counts = c.opts.map(() => 0);
      Object.values(pp).forEach(p => { if (p && p[c.id] !== undefined && counts[p[c.id]] !== undefined) counts[p[c.id]]++; });
      return { id: c.id, name: c.name, opts: c.opts, win: c.win === undefined ? -1 : c.win, mine: uid && pp[uid] && pp[uid][c.id] !== undefined ? pp[uid][c.id] : -1, counts };
    });
    const score = {};
    Object.keys(pp).forEach(u => { score[u] = cats.filter(c => c.win !== undefined && c.win >= 0 && pp[u][c.id] === c.win).length; });
    v.board = top(score, 10, s => s).filter(r => r.v > 0 || cats.some(c => c.win >= 0)).map(r => ({ id: r.id, n: r.v }));
    v.players = Object.keys(pp).length; v.myScore = uid ? score[uid] || 0 : 0;
    if (admin) v.src = cats.map(c => c.name + ": " + c.opts.join(" | ")).join("\n");
  }
  if (k.kind === "trivia") {
    const qs = x.qs || [], ta = x.ta || {};
    v.qs = qs.map(q => {
      const mine = uid && ta[uid] && ta[uid][q.id] !== undefined ? ta[uid][q.id] : -1;
      return { id: q.id, q: q.q, opts: q.opts, mine, ans: (mine >= 0 || x.closed || admin) ? q.ans : -1 };
    });
    const score = {};
    Object.keys(ta).forEach(u => { score[u] = qs.filter(q => ta[u][q.id] === q.ans).length; });
    v.board = top(score, 10, s => s).map(r => ({ id: r.id, n: r.v }));
    v.players = Object.keys(ta).length; v.myScore = uid ? score[uid] || 0 : 0; v.total = qs.length;
    if (admin) v.src = qs.map(q => [q.q, q.opts[q.ans], ...q.opts.filter((_, i) => i !== q.ans)].join(" | ")).join("\n");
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
    v.players = all.length; v.total = all.reduce((n, l) => n + l.length, 0); v.done = all.reduce((n, l) => n + l.filter(i => i.done).length, 0);
  }
  if (k.kind === "secretsanta") {
    const s = x.ss || {}, joined = s.joined || {}, me = uid ? joined[uid] : null;
    v.joined = Object.keys(joined).length; v.matched = !!s.matched; v.revealed = !!s.revealed;
    v.me = me ? { likes: me.likes, never: me.never } : null;
    if (uid && s.matched && me) {
      const to = s.pairs && s.pairs[uid], r = to && joined[to];
      v.to = r ? { id: to, likes: r.likes, never: r.never } : null;
      v.gift = s.gifts && s.gifts[uid] ? s.gifts[uid] : null;
      const from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === uid);
      const got = from && s.gifts && s.gifts[from];
      v.got = got ? { t: got.t, why: got.why, from: s.revealed ? from : "" } : null;
      v.thanks = s.thanks && s.thanks[uid] ? s.thanks[uid] : "";
      if (s.revealed && from) v.santa = from;
    }
    if (admin) { v.gifts = Object.keys(s.gifts || {}).length; v.thanksN = Object.keys(s.thanks || {}).length; }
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

  /* ---- Awards predictions ---- */
  if (k.kind === "predictions") {
    if (op === "pcats") {
      if (!admin) bad("Admins only");
      const old = x.cats || [], lines = String(d.text || "").split("\n").map(l => l.trim()).filter(Boolean);
      if (lines.length > 30) bad("Up to 30 categories");
      x.cats = lines.map(l => {
        const i = l.indexOf(":"); if (i < 1) bad("Each line needs a category, a colon and the nominees: Best Picture: A | B | C");
        const name = clip(l.slice(0, i), 60), opts = l.slice(i + 1).split("|").map(o => clip(o, 60)).filter(Boolean).slice(0, 10);
        if (opts.length < 2) bad("'" + name + "' needs at least 2 nominees");
        const o = old.find(c => c.name === name);
        return { id: o ? o.id : id8(), name, opts, ...(o && o.win !== undefined && o.opts.join("|") === opts.join("|") ? { win: o.win } : {}) };
      });
      return;
    }
    if (op === "pwin") {
      if (!admin) bad("Admins only");
      const c = (x.cats || []).find(z => z.id === d.c) || bad("Category not found"), i = parseInt(d.i, 10);
      if (!(i >= 0 && i < c.opts.length)) bad("Pick a nominee");
      if (c.win === i) delete c.win; else c.win = i;
      return;
    }
    if (op === "ppick") {
      member(); open();
      const c = (x.cats || []).find(z => z.id === d.c) || bad("Category not found"), i = parseInt(d.i, 10);
      if (c.win !== undefined) bad("This category already has a winner");
      if (!(i >= 0 && i < c.opts.length)) bad("Pick a nominee");
      x.pp = x.pp || {}; const p = x.pp[uid] || (x.pp[uid] = {});
      if (p[c.id] === i) delete p[c.id]; else p[c.id] = i;
      return;
    }
  }

  /* ---- Trivia night ---- */
  if (k.kind === "trivia") {
    if (op === "tqs") {
      if (!admin) bad("Admins only");
      const old = x.qs || [], lines = String(d.text || "").split("\n").map(l => l.trim()).filter(Boolean);
      if (lines.length > 50) bad("Up to 50 questions");
      x.qs = lines.map(l => {
        const p = l.split("|").map(s => clip(s, 100)).filter(Boolean);
        if (p.length < 3 || p.length > 6) bad("Each line: question | right answer | wrong answer | (up to 4 wrong). Problem line: " + clip(l, 40));
        const right = p[1], opts = shuffle(p.slice(1)), o = old.find(q => q.q === p[0]);
        if (o && o.opts[o.ans] === right && [...o.opts].sort().join("|") === [...opts].sort().join("|")) return o;
        return { id: o ? o.id : id8(), q: p[0], opts, ans: opts.indexOf(right) };
      });
      return;
    }
    if (op === "tans") {
      member(); open();
      const q = (x.qs || []).find(z => z.id === d.q) || bad("Question not found"), i = parseInt(d.i, 10);
      if (!(i >= 0 && i < q.opts.length)) bad("Pick an answer");
      x.ta = x.ta || {}; const a = x.ta[uid] || (x.ta[uid] = {});
      if (a[q.id] !== undefined) bad("You already answered this one");
      a[q.id] = i;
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
    if (op === "rtick") {
      member();
      const l = (x.rs && x.rs[uid]) || bad("Write your resolutions first"), i = parseInt(d.i, 10);
      if (!l[i]) bad("Resolution not found");
      l[i].done = !l[i].done;
      return;
    }
  }

  /* ---- Secret Santa ---- */
  if (k.kind === "secretsanta") {
    const s = x.ss || (x.ss = { joined: {}, pairs: {}, gifts: {}, thanks: {}, matched: false, revealed: false });
    if (op === "ssjoin") {
      member(); open();
      if (s.matched) bad("Matching already happened, so new people cannot join");
      const likes = clip(d.likes, 300), never = clip(d.never, 200);
      if (!likes) bad("Tell your Santa what you are into");
      s.joined[uid] = { likes, never, ts: Date.now() };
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
      s.pairs = best; s.matched = true; s.gifts = {}; s.thanks = {}; s.revealed = false;
      return;
    }
    if (op === "ssreset") {
      if (!admin) bad("Admins only");
      s.pairs = {}; s.matched = false; s.gifts = {}; s.thanks = {}; s.revealed = false;
      return;
    }
    if (op === "ssgift") {
      member(); open();
      if (!s.matched || !s.pairs[uid]) bad("You have no match yet");
      const t = clip(d.t, 160), why = clip(d.why, 300);
      if (!t) bad("Write what you recommend first");
      s.gifts[uid] = { t, why, ts: Date.now() };
      return;
    }
    if (op === "ssthanks") {
      member();
      const from = Object.keys(s.pairs || {}).find(g => s.pairs[g] === uid);
      if (!from || !s.gifts[from]) bad("You have not received a gift yet");
      const t = clip(d.t, 400);
      if (!t) bad("Write what you thought first");
      s.thanks[uid] = t;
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
    if (x.pp) delete x.pp[id]; if (x.ta) delete x.ta[id]; if (x.bo) delete x.bo[id]; if (x.rs) delete x.rs[id];
    const s = x.ss; if (s) {
      delete s.joined[id]; delete s.gifts[id]; delete s.thanks[id];
      if (s.matched && (s.pairs[id] || Object.values(s.pairs).includes(id))) { s.pairs = {}; s.matched = false; s.gifts = {}; s.thanks = {}; s.revealed = false; }
    }
  });
}

/* the one function the api calls for the "evact" action */
export function evCase({ db, d, uid, admin, bad, id8, clip, blockedSet }) {
  const k = db.events.find(z => z.id === d.id) || bad("Event not found");
  if (!k.x) k.x = {};
  evAct({ k, op: String(d.op || ""), d, uid, admin, bad, id8, clip, blocked: (a, b) => blockedSet(db, a).has(b) });
}
