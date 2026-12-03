/* evx.js: extra features for seasonal events (Awards predictions, Trivia, Best of, Resolutions, Secret Santa).
   All data lives inside the event itself in event.x, so nothing new is needed in META or PIECES.
   Used by api (index.js): see the 6 small edits in api-edits.txt. */

/* CHANGED: the music slots now come right after TV / movies.
   The "most played" slot got its own key ("song1"), because two slots sharing the key "song" overwrote each other.
   "song" stays the Top 4 slot, so answers already saved under "song" keep working. */
const BEST_SLOTS = [
  { k: "tv", label: "Top 5 movies or shows of 2026, ranked", n: 5 },
  { k: "song", label: "Your top 4 most played songs, albums or artists of 2026", n: 4 },
  { k: "bk", label: "Top 3 books of 2026", n: 3 },
  { k: "gm", label: "Your most played game of 2026", n: 1 },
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
/* plain-text summary of what one member did in an event, used for sharing on their profile */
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

/* is this member in the event? An explicit Join or Leave (x.jn) wins.
   Older members who already took part before Join existed count as joined, so nobody is locked out. */
const inEv = (k, u) => {
  if (!u) return false;
  const x = X(k);
  if (x.jn && x.jn[u] !== undefined) return !!x.jn[u];
  if (k.kind === "secretsanta") return !!(x.ss && x.ss.joined && x.ss.joined[u]);
  return summ(k, u).length > 0;
};

/* everyone who is in the event: pressed Join (and did not leave) or already took part before Join existed */
const memberIds = k => {
  const x = X(k), set = new Set();
  Object.keys(x.jn || {}).forEach(u => { if (x.jn[u]) set.add(u); });
  [x.pp, x.ta, x.bo, x.rs, x.ss && x.ss.joined].forEach(o => Object.keys(o || {}).forEach(u => set.add(u)));
  Object.values(x.gr || {}).forEach(r => Object.keys(r || {}).forEach(u => set.add(u)));
  Object.values(x.gl || {}).forEach(l => (l || []).forEach(e => set.add(e.by)));
  return [...set].filter(u => inEv(k, u));
};
/* started = did anything. unfinished = joined but still has something to do (used for the nudge). */
const started = (k, u) => (k.kind === "secretsanta" ? !!(X(k).ss && X(k).ss.joined && X(k).ss.joined[u]) : summ(k, u).length > 0);
const unfinished = (k, u) => {
  if (!started(k, u)) return true;
  if (k.kind === "secretsanta") { const s = X(k).ss || {}; return (!!s.giveOn || (!!s.giveAt && Date.now() >= s.giveAt)) && !ssGifts(s, u).length; }
  return false;
};

/* Secret Santa flow: join = send your wishlist (it locks the moment giving opens). When the admin opens giving (date or button) everyone is
   assigned a person and sees that person's wishlist, then sends them 1 to 3 recommendations (locked the moment gifts are delivered).
   When the admin delivers gifts (date or button) each person receives theirs, plus 1 surprise gift from the team matched to their wishlist.
   CHANGED: if someone's Santa sent nothing, they get 3 team surprise gifts instead (not just 1).
   The reveal (who was who) can only happen AFTER gifts are delivered.
   Secret Santa assignment: one circle, each person gives to the next. The order comes from a seed saved with the event,
   so everyone sees the same result without the admin matching anyone. It is saved ("frozen") the first time giving is used. */
const hs = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return h >>> 0; };
const ssCircle = (ids, seed, t) => {
  if (ids.length < 3) return {};
  const a = ids.slice().sort((p, q) => hs(seed + ":" + t + ":" + p) - hs(seed + ":" + t + ":" + q) || (p < q ? -1 : 1)), pairs = {};
  a.forEach((g, i) => { pairs[g] = a[(i + 1) % a.length]; });
  return pairs;
};
const ssGifts = (s, u) => { const g = s.gifts && s.gifts[u]; return Array.isArray(g) ? g : g ? [g] : []; };
/* NEW: how many surprise gifts each member should get.
   3 if their Santa sent nothing, 1 if their Santa did send picks. */
const ssNeed = (s, joined, pairs) => {
  const o = {};
  Object.keys(joined).forEach(u => {
    const f = Object.keys(pairs || {}).find(g => pairs[g] === u);
    o[u] = f && ssGifts(s, f).length ? 1 : 3;
  });
  return o;
};
/* surprise gifts from the team, matched to each member's wishlist categories. Gifts in a category the member asked for are preferred,
   and the least-used one is picked first so they spread out. Same seed = same result, so it is stable between page loads.
   CHANGED: returns a LIST of gift ids per member (need[u] of them, all different; fewer only if there are not enough gifts in the pool). */
const ssAlign = (ag, joined, seed, need) => {
  const out = {}; if (!ag.length) return out;
  const use = {}; ag.forEach(a => { use[a.id] = 0; });
  Object.keys(joined).sort((p, q) => hs(seed + ":m:" + p) - hs(seed + ":m:" + q) || (p < q ? -1 : 1)).forEach(u => {
    const cats = wantsOf(joined[u]).map(w => w.c), n = Math.min((need && need[u]) || 1, ag.length), got = [];
    for (let i = 0; i < n; i++) {
      const left = ag.filter(a => !got.includes(a.id)), fit = left.filter(a => cats.includes(a.c)), pool = fit.length ? fit : left;
      const min = Math.min(...pool.map(a => use[a.id]));
      const c = pool.filter(a => use[a.id] === min).sort((a, b) => hs(seed + ":" + u + ":" + a.id) - hs(seed + ":" + u + ":" + b.id) || (a.id < b.id ? -1 : 1))[0];
      got.push(c.id); use[c.id]++;
    }
    out[u] = got;
  });
  return out;
};

/* what each member is allowed to see: never raw data like other people's answers, picks or wishes */
export function evView(k, uid, admin) {
  const x = X(k), on = ["predictions", "trivia", "bestof", "resolutions", "secretsanta", "wrapped"].includes(k.kind);
  const v = { kind: k.kind, on: on || SEASON.includes(k.kind), closed: !!x.closed };
  if (!v.on) return v;
  /* NEW: join state and the admin's "how it works" text (members only see the text after they join) */
  v.inEv = !!admin || inEv(k, uid);
  v.hasHow = !!x.how;
  v.how = (admin || inEv(k, uid)) ? (x.how || "") : "";
  v.joinN = Object.values(x.jn || {}).filter(Boolean).length;
  { /* NEW: live participation summary for everyone, member list and nudge info */
    const ids = k.kind === "wrapped" ? [] : memberIds(k), did = ids.filter(u => started(k, u)).length;
    v.part = { joined: ids.length, done: did, left: ids.length - did };
    v.pin = x.pin || null;
    const fresh = x.nudgeAt && Date.now() - x.nudgeAt < 14 * 864e5;
    v.nudge = fresh && uid && !admin && inEv(k, uid) && unfinished(k, uid) ? (x.nudgeMsg || "Please finish what you started in this event.") : "";
    if (admin) {
      v.nudgeAt = x.nudgeAt || 0; v.unfinished = ids.filter(u => unfinished(k, u)).length;
      v.members = ids.slice(0, 300).map(u => ({ id: u, ts: x.jn && x.jn[u] > 1 ? x.jn[u] : 0, done: started(k, u) })).sort((a, b) => (a.ts || 9e15) - (b.ts || 9e15));
    }
  }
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
    /* three steps, each opened by a date or by the admin pressing "allow now":
       1) wishlist  2) giving (you see only the wishlist of the person you were assigned)  3) receiving, then the reveal of who your Santa was.
       CHANGED: the reveal only works after gifts are delivered (recvOk). */
    const s = x.ss || {}, joined = s.joined || {}, me = uid ? joined[uid] : null;
    const nowT = Date.now(), giveOk = !!s.giveOn || (!!s.giveAt && nowT >= s.giveAt), recvOk = !!s.recvOn || (!!s.recvAt && nowT >= s.recvAt), rev = recvOk && (!!s.revealed || (!!s.revealAt && nowT >= s.revealAt));
    const frozen = !!(s.pairs && Object.keys(s.pairs).length), pairs = frozen ? s.pairs : ssCircle(Object.keys(joined), s.seed || "", 0);
    const pick = r => ({ c: r.c, t: r.t, why: r.why });
    /* CHANGED: surprise gifts. need = 3 for someone whose Santa sent nothing, 1 for everyone else. */
    const ag = s.agifts || [], need = ssNeed(s, joined, pairs), auto = recvOk && ag.length ? ssAlign(ag, joined, s.seed || "", need) : {};
    const teamOf = u => {
      const m = s.mix && s.mix[u], mm = Array.isArray(m) ? m : m ? [m] : [];
      const ids = mm.length && mm.length === Math.min(need[u] || 1, ag.length) ? mm : (auto[u] || []);
      return ids.map(gid => ag.find(a => a.id === gid)).filter(Boolean);
    };
    v.cats = SS_CATS;
    v.joined = Object.keys(joined).length; v.giveOk = giveOk; v.recvOk = recvOk; v.revealed = rev;
    v.giveAt = s.giveAt || 0; v.recvAt = s.recvAt || 0; v.revealAt = s.revealAt || 0;
    v.me = me ? { wants: wantsOf(me), never: me.never } : null;
    if (uid && me) {
      const toId = pairs[uid], r = toId && joined[toId];
      v.to = giveOk && r ? { id: rev ? toId : "", wants: wantsOf(r), never: r.never } : null; /* who it is stays hidden until the reveal */
      v.needMore = giveOk && !r;
      v.gift = ssGifts(s, uid).map(pick);
      const from = Object.keys(pairs).find(g => pairs[g] === uid), got = from ? ssGifts(s, from) : [];
      if (recvOk) {
        const team = teamOf(uid);
        if (got.length) { v.got = { from: rev ? from : "", items: got.map(pick) }; v.bonus = team.length ? pick(team[0]) : null; } /* Santa sent picks: 1 surprise gift as a bonus */
        else if (team.length) { v.got = { from: "", team: true, items: team.map(pick) }; v.bonus = null; } /* Santa sent nothing: 3 team gifts take its place */
        else v.bonus = null;
      }
      v.thanks = s.thanks && s.thanks[uid] ? s.thanks[uid] : "";
      /* CHANGED: only name the Santa if they actually sent picks (not when the team gift took their place) */
      if (rev && from && ssGifts(s, from).length) v.santa = from;
    }
    const sh = s.share || {}; v.shares = [];
    Object.keys(sh).forEach(u => {
      const f = sh[u], m = joined[u]; if (!f || !m) return;
      const o = { id: u }, from = Object.keys(pairs).find(g => pairs[g] === u), got = from ? ssGifts(s, from) : [], mine = ssGifts(s, u);
      if (f.wish) o.wish = wantsOf(m);
      if (f.got && recvOk && got.length) o.got = { from: rev ? from : "", items: got.map(pick) };
      if (f.thanks && s.thanks && s.thanks[u]) o.thanks = s.thanks[u];
      if (f.sent && rev && mine.length) o.sent = { to: pairs[u] || "", items: mine.map(pick) };
      if (Object.keys(o).length > 1) v.shares.push(o);
    });
    v.myShare = uid && sh[uid] ? sh[uid] : {};
    if (admin) { v.manual = { give: !!s.giveOn, recv: !!s.recvOn, rev: !!s.revealed }; v.frozen = frozen; v.gifts = Object.keys(s.gifts || {}).filter(u => ssGifts(s, u).length).length; v.thanksN = Object.keys(s.thanks || {}).length; v.agifts = s.agifts || []; v.mixed = Object.keys(s.mix || {}).length; }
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

  /* NEW: admin writes the long "how to take part / how it works" text, members join and leave */
  if (op === "ehow") { if (!admin) bad("Admins only"); x.how = clip(d.text, 6000); return; }
  if (op === "enudge") { if (!admin) bad("Admins only"); x.nudgeAt = Date.now(); x.nudgeMsg = clip(d.t, 160); return; }
  if (op === "epin") {
    if (!admin) bad("Admins only");
    if (d.on) x.pin = { at: Number(d.at) > 0 ? Number(d.at) : 0, label: clip(d.label, 60) }; else delete x.pin;
    return;
  }
  if (op === "eremove") {
    if (!admin) bad("Admins only");
    const u = String(d.u || ""); if (!u) bad("Pick a member");
    x.jn = x.jn || {}; x.jn[u] = 0; /* they are out; their answers are kept and they can join again */
    if (x.ss && x.ss.joined && !(x.ss.pairs && Object.keys(x.ss.pairs).length)) delete x.ss.joined[u]; /* Secret Santa: assignments stay once giving has started */
    return;
  }
  if (op === "ejoin") {
    member();
    x.jn = x.jn || {};
    x.jn[uid] = inEv(k, uid) ? 0 : Date.now(); /* join (saves the time), or leave (their answers are kept) */
    return;
  }
  /* NEW: members must join before they can take part (admins are always in) */
  if (!admin && uid && !inEv(k, uid)) bad("Join the event first, then you can take part");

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

  /* ---- Secret Santa: wishlist first, then giving opens, then receiving opens (each by date or by the admin).
          Everyone is assigned one person automatically and sends them 1 to 3 recommendations.
          The reveal (who was who) only works after gifts are delivered. ---- */
  if (k.kind === "secretsanta") {
    const s = x.ss || (x.ss = { joined: {}, pairs: {}, gifts: {}, thanks: {}, revealed: false });
    s.joined = s.joined || {}; s.gifts = s.gifts || {}; s.thanks = s.thanks || {};
    const giveOk = () => !!s.giveOn || (!!s.giveAt && Date.now() >= s.giveAt);
    const recvOk = () => !!s.recvOn || (!!s.recvAt && Date.now() >= s.recvAt);
    /* CHANGED: the reveal needs gifts to be delivered first */
    const rev = () => recvOk() && (!!s.revealed || (!!s.revealAt && Date.now() >= s.revealAt));
    const isFrozen = () => !!(s.pairs && Object.keys(s.pairs).length);
    const freeze = () => {
      if (isFrozen()) return;
      const ids = Object.keys(s.joined);
      if (ids.length < 3) bad("You need at least 3 people with wishlists before giving can start");
      s.seed = s.seed || id8();
      let best = null;
      for (let t = 0; t < 60 && !best; t++) {
        const p = ssCircle(ids, s.seed, t);
        if (!ids.some(g => blocked(g, p[g]) || blocked(p[g], g))) best = p;
      }
      if (!best) bad("Could not find an assignment that avoids blocked people");
      s.pairs = best;
    };
    const from = u => Object.keys(s.pairs || {}).find(g => s.pairs[g] === u);
    const mineN = () => ssGifts(s, uid).length;
    if (op === "ssjoin") {
      member(); open();
      if (isFrozen() || giveOk()) bad("Wishlists are sent and locked now that giving has started, so they can't be edited. You can still ask the admin to reset.");
      const wants = (Array.isArray(d.wants) ? d.wants : []).slice(0, 3).map(w => ({ c: SS_CATS.includes(w && w.c) ? w.c : "Other", t: clip(w && w.t, 120) })).filter(w => w.t);
      if (!wants.length) bad("Tell your Santa at least one thing you would like to receive");
      s.seed = s.seed || id8();
      s.joined[uid] = { wants, never: clip(d.never, 200), ts: Date.now() };
      return;
    }
    if (op === "ssleave") {
      member();
      if (isFrozen() || giveOk()) bad("Giving has started, so you cannot leave now");
      delete s.joined[uid];
      return;
    }
    if (op === "ssgift") {
      member(); open();
      if (!giveOk()) bad("Giving is not open yet");
      if (recvOk()) bad("Gifts have been delivered, so your picks are locked and can't be edited or unsent");
      if (!s.joined[uid]) bad("Add your wishlist first");
      freeze();
      if (!s.pairs[uid]) bad("You were not part of the assignment");
      const recs = (Array.isArray(d.recs) ? d.recs : []).slice(0, 3).map(r => ({ c: SS_CATS.includes(r && r.c) ? r.c : "Other", t: clip(r && r.t, 160), why: clip(r && r.why, 300) })).filter(r => r.t);
      if (!recs.length) bad("Send at least one gift (up to 3)");
      if (recs.some(r => !r.why)) bad("For each gift, say why you picked it and what it is about (a short premise)");
      const old = ssGifts(s, uid);
      recs.forEach(r => { const o = old.find(z => z.t === r.t); r.id = o ? o.id : id8(); });
      s.gifts[uid] = recs;
      return;
    }
    if (op === "ssthanks") {
      member();
      if (!recvOk()) bad("Gifts are not delivered yet");
      const f = from(uid);
      /* thanks works for a Santa's picks or, when the Santa sent nothing, for the team's surprise gifts */
      if (!((f && ssGifts(s, f).length) || (s.agifts || []).length)) bad("Your gift has not arrived yet");
      const t = clip(d.t, 400);
      if (!t) bad("Write your thank you first");
      s.thanks[uid] = t;
      return;
    }
    if (op === "sshare") {
      member();
      const kk = String(d.k || "");
      if (!["wish", "got", "thanks", "sent"].includes(kk)) bad("Nothing to share");
      if (!s.joined[uid]) bad("Add your wishlist first");
      const f = from(uid);
      if (kk === "got" && !(recvOk() && f && ssGifts(s, f).length)) bad("Your picks have not arrived yet");
      if (kk === "thanks" && !s.thanks[uid]) bad("Write your thank you first");
      if (kk === "sent" && !(rev() && mineN())) bad("You can share this after the reveal");
      s.share = s.share || {}; const sf = s.share[uid] || (s.share[uid] = {});
      if (sf[kk]) delete sf[kk]; else sf[kk] = 1;
      return;
    }
    /* Surprise Santa: extra picks from the admin. Each member gets 1 as a bonus, matched to the categories on their wishlist.
       CHANGED: someone whose Santa sent nothing gets 3 of them instead. */
    if (op === "ssadd") {
      if (!admin) bad("Admins only");
      s.agifts = s.agifts || [];
      if (s.agifts.length >= 30) bad("Up to 30 surprise gifts");
      const c = SS_CATS.includes(d.c) ? d.c : "Other", t = clip(d.t, 160), why = clip(d.why, 300);
      if (!t) bad("Write the gift first");
      s.agifts.push({ id: id8(), c, t, why });
      return;
    }
    if (op === "ssdel") {
      if (!admin) bad("Admins only");
      s.agifts = (s.agifts || []).filter(a => a.id !== d.a); s.mix = {};
      return;
    }
    /* save a fresh wishlist-aligned shuffle of the surprise gifts (without it, the same matching is worked out automatically) */
    if (op === "ssmix") {
      if (!admin) bad("Admins only");
      const g = s.agifts || [], ids = Object.keys(s.joined);
      if (!g.length) bad("Add at least one surprise gift first");
      if (!ids.length) bad("Nobody has joined yet");
      s.mix = ssAlign(g, s.joined, id8(), ssNeed(s, s.joined, s.pairs || {}));
      return;
    }
    /* schedule: when giving opens, when picks open, when members see who their Secret Santa was. Empty = not scheduled. */
    if (op === "ssdates") {
      if (!admin) bad("Admins only");
      const a = Number(d.give) || 0, b = Number(d.recv) || 0, c = Number(d.reveal) || 0;
      if (a && b && b < a) bad("Picks cannot open before giving opens");
      if (b && c && c < b) bad("The reveal must be on or after the day picks open");
      if (a && c && c < a) bad("The reveal must be on or after the day giving opens");
      s.giveAt = a > 0 ? a : 0; s.recvAt = b > 0 ? b : 0; s.revealAt = c > 0 ? c : 0;
      return;
    }

    /* admin override: open or close a step right now. Opening giving also saves the assignment. */
    if (op === "ssphase") {
      if (!admin) bad("Admins only");
      const kk = String(d.k || "");
      if (kk === "give") { if (!s.giveOn) freeze(); s.giveOn = !s.giveOn; }
      else if (kk === "recv") { if (!s.recvOn && !giveOk()) bad("Open giving first"); s.recvOn = !s.recvOn; }
      else bad("Nothing to change");
      return;
    }
    if (op === "ssreveal") {
      if (!admin) bad("Admins only");
      /* CHANGED: can only be turned on after gifts are delivered (turning it off is always allowed) */
      if (!s.revealed && !recvOk()) bad("Deliver the gifts first, then reveal");
      s.revealed = !s.revealed;
      return;
    }
    /* admin: start over (wishlists stay, assignments, gifts and thank-yous are cleared) */
    if (op === "ssreset") {
      if (!admin) bad("Admins only");
      s.pairs = {}; s.gifts = {}; s.thanks = {}; s.mix = {}; s.revealed = false; s.giveOn = false; s.recvOn = false; s.seed = id8();
      return;
    }
  }
  bad("That is not available for this event");
}

/* when someone deletes their account: remove them from every event */
export function evPurge(db, id) {
  (db.events || []).forEach(k => {
    const x = k.x; if (!x) return;
    if (x.pp) delete x.pp[id]; if (x.ta) delete x.ta[id]; if (x.bo) delete x.bo[id]; if (x.rs) delete x.rs[id]; if (x.rsh) delete x.rsh[id]; if (x.sh) delete x.sh[id]; if (x.jn) delete x.jn[id];
    Object.values(x.gr || {}).forEach(r => { delete r[id]; });
    Object.keys(x.gl || {}).forEach(g => { x.gl[g] = x.gl[g].filter(e => e.by !== id); });
    const s = x.ss; if (s) {
      if (s.joined) delete s.joined[id];
      if (s.gifts) delete s.gifts[id]; if (s.thanks) delete s.thanks[id]; if (s.mix) delete s.mix[id]; if (s.share) delete s.share[id];
      if (s.pairs && (s.pairs[id] || Object.values(s.pairs).includes(id))) { s.pairs = {}; s.gifts = {}; s.thanks = {}; s.mix = {}; s.revealed = false; s.seed = Math.random().toString(36).slice(2, 10); }
    }
  });
}

/* NEW: share from any event as a normal post on Home (it is also tagged with the event).
   Secret Santa only includes what is already allowed to be seen (no Santa names before the reveal). One post per member per event: posting again updates it. */
const ssSumm = (k, uid) => {
  const s = X(k).ss || {}, joined = s.joined || {}, m = joined[uid], L = [];
  if (!m) return L;
  const now = Date.now(), recvOk = !!s.recvOn || (!!s.recvAt && now >= s.recvAt), rev = recvOk && (!!s.revealed || (!!s.revealAt && now >= s.revealAt));
  const pairs = s.pairs && Object.keys(s.pairs).length ? s.pairs : ssCircle(Object.keys(joined), s.seed || "", 0);
  const line = r => r.t + " (" + r.c + ")" + (r.why ? " - " + r.why : "");
  L.push("🎁 My wishlist: " + wantsOf(m).map(w => w.c + ": " + w.t).join("; "));
  if (m.never) L.push("🚫 Never recommend: " + m.never);
  if (recvOk) {
    const from = Object.keys(pairs).find(g => pairs[g] === uid), got = from ? ssGifts(s, from) : [];
    const ag = s.agifts || [], need = ssNeed(s, joined, pairs), auto = ag.length ? ssAlign(ag, joined, s.seed || "", need) : {};
    const mx = s.mix && s.mix[uid], mm = Array.isArray(mx) ? mx : mx ? [mx] : [];
    const ids = mm.length && mm.length === Math.min(need[uid] || 1, ag.length) ? mm : (auto[uid] || []);
    const team = ids.map(gid => ag.find(a => a.id === gid)).filter(Boolean);
    if (got.length) { L.push("🎅 My Secret Santa sent me: " + got.map(line).join("; ")); if (team.length) L.push("🍊 Surprise gift from the team: " + line(team[0])); }
    else if (team.length) L.push("🍊 Surprise gifts from the team: " + team.map(line).join("; "));
  }
  if (s.thanks && s.thanks[uid]) L.push("💌 My thank you: " + s.thanks[uid]);
  if (rev && ssGifts(s, uid).length) L.push("✅ What I gave: " + ssGifts(s, uid).map(line).join("; "));
  return L;
};
const wrapSumm = (db, uid, y) => {
  const l = db.posts.filter(p => p.by === uid && !p.draft && !p.evShare && new Date(p.ts).getFullYear() === y), L = [];
  if (!l.length) return L;
  const rated = l.filter(p => p.rating > 0), cnt = {};
  l.forEach(p => { cnt[p.type] = (cnt[p.type] || 0) + 1; });
  const cat = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0], best = l.slice().sort((a, b) => (b.likedBy || []).length - (a.likedBy || []).length)[0];
  L.push("📝 " + l.length + " posts in " + y);
  if (rated.length) L.push("🍊 Average rating: " + (rated.reduce((n, p) => n + p.rating, 0) / rated.length).toFixed(1));
  if (cat) L.push("🏷️ Most posted: " + cat[0] + " (" + cat[1] + ")");
  if (best && (best.likedBy || []).length) L.push("❤️ Most loved: " + best.title + " (" + best.likedBy.length + " tangerines)");
  return L;
};
function evPost({ db, k, d, uid, admin, bad, id8, clip }) {
  if (!uid) bad("Log in first");
  if (!db.users.some(u => u.id === uid)) bad("Log in first");
  if (k.status === "draft" || k.status === "archived") bad("This event is not open");
  if (!admin && k.kind !== "wrapped" && !inEv(k, uid)) bad("Join the event first, then you can share");
  const y = parseInt(d.y, 10) >= 2000 ? parseInt(d.y, 10) : new Date().getFullYear();
  const lines = k.kind === "secretsanta" ? ssSumm(k, uid) : k.kind === "wrapped" ? wrapSumm(db, uid, y) : summ(k, uid);
  if (!lines.length) bad(k.kind === "wrapped" ? "Post something this year first" : "Take part first, then you can post it");
  const title = clip(k.kind === "wrapped" ? "My " + y + " Wrapped" : "My " + k.title, 100), text = clip(lines.join("\n"), 10000);
  const old = db.posts.find(p => p.by === uid && p.event === k.id && p.evShare);
  if (old) { Object.assign(old, { title, text, media: clip(k.title, 80), edited: true }); return; }
  db.posts.push({ id: id8(), by: uid, type: "Other", media: clip(k.title, 80), title, text, rating: 0, spoiler: false, ts: Date.now(), likedBy: [], comments: [], event: k.id, evShare: true });
}

/* the one function the api calls for the "evact" action */
export function evCase({ db, d, uid, admin, bad, id8, clip, blockedSet }) {
  const k = db.events.find(z => z.id === d.id) || bad("Event not found");
  if (!k.x) k.x = {};
  if (String(d.op || "") === "evpost") { evPost({ db, k, d, uid, admin, bad, id8, clip }); return; }
  evAct({ k, op: String(d.op || ""), d, uid, admin, bad, id8, clip, blocked: (a, b) => blockedSet(db, a).has(b) });
}
