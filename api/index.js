import { Redis } from "@upstash/redis";
import { gzipSync, gunzipSync } from "node:zlib";
import nodemailer from "nodemailer";
import { evView, evCase, evPurge, evCleanup, resShown, resAgeOk } from "./evx.js";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from "node:crypto";

const redis = Redis.fromEnv({ automaticDeserialization: false });
/* CHANGED: "subs" added (Submission box: finished pieces from team members) */
const PIECES = ["users", "posts", "lists", "msgs", "clubs", "cmsgs", "features", "meta", "tposts", "pitches", "subs", "flipbooks"];
/* CHANGED: "picks" added (Fresh pick list with draft / live / archived) */
/* CHANGED: "issues" added (Zine issues, written by Editorial) */
/* CHANGED: "events" added (seasonal events: awards predictions, Wrapped, horror week, custom) */
/* CHANGED: "meets" added (Parties: watch party, listening party, read-along, game night) */
const META = ["reports", "pick", "picks", "suspended", "sessions", "resets", "fails", "core", "admins", "mods", "banner", "prompts", "polls", "bingos", "reposts", "about", "times", "crew", "tstaff", "pitchOpen", "subOpen", "joinOff", "idOn", "idqr", "issues", "legal", "asks", "askOpen", "swaps", "events", "takes", "guesses", "challenges", "meets", "seasonOff"];
const pack = v => gzipSync(JSON.stringify(v)).toString("base64");
const unpack = s => JSON.parse(gunzipSync(Buffer.from(s, "base64")).toString());
async function load() {
  const raw = await redis.mget(...PIECES.map(k => "tg:" + k));
  const base = fresh(), db = {};
  PIECES.forEach((k, i) => {
    const v = raw[i] ? unpack(raw[i]) : null;
    if (k === "meta") META.forEach(m => { db[m] = v && v[m] !== undefined ? v[m] : base[m]; });
    else db[k] = v || base[k];
  });
  if (Array.isArray(db.core)) { const o = {}; db.core.forEach(x => { o[x] = "writer"; }); db.core = o; }
  /* Editorial Team roles are now a list, so one person can be a writer and an editor.
     Old single roles are converted: "writer" stays a writer, "editor" keeps both abilities it had before. */
  Object.keys(db.core).forEach(k => {
    const v = db.core[k];
    if (typeof v === "string") db.core[k] = v === "editor" ? ["writer", "editor"] : ["writer"];
    else if (!Array.isArray(v)) delete db.core[k];
  });
  if (!db.crew || typeof db.crew !== "object" || Array.isArray(db.crew)) db.crew = {};
  /* CHANGED: team badges were renamed. Anyone who already holds an old badge name gets the new one. */
  const CREW_OLD = { "Community Management": "Community and Engagement", "Promotion & Publication": "Creatives and Publishing" };
  Object.keys(db.crew).forEach(k => { if (CREW_OLD[db.crew[k]]) db.crew[k] = CREW_OLD[db.crew[k]]; });
  if (!db.tstaff || typeof db.tstaff !== "object" || Array.isArray(db.tstaff)) db.tstaff = {};
  if (!Array.isArray(db.tposts)) db.tposts = [];
  if (!Array.isArray(db.pitches)) db.pitches = [];
  if (!Array.isArray(db.subs)) db.subs = [];
  if (!Array.isArray(db.flipbooks)) db.flipbooks = [];
  db.tposts.forEach(x => { if (!Array.isArray(x.likedBy)) x.likedBy = []; });
  db.flipbooks.forEach(x => { if (!Array.isArray(x.likedBy)) x.likedBy = []; if (!Array.isArray(x.comments)) x.comments = []; });
  db.pitchOpen = !!db.pitchOpen;
  db.subOpen = !!db.subOpen;
  if (!Array.isArray(db.issues)) db.issues = [];
  db.idOn = !!db.idOn;
  if (!db.legal || typeof db.legal !== "object" || Array.isArray(db.legal)) db.legal = {};
  if (!Array.isArray(db.asks)) db.asks = [];
  if (!Array.isArray(db.swaps)) db.swaps = [];
  if (!Array.isArray(db.events)) db.events = [];
  if (!Array.isArray(db.takes)) db.takes = [];
  if (!Array.isArray(db.guesses)) db.guesses = [];
  if (!Array.isArray(db.challenges)) db.challenges = [];
  if (!Array.isArray(db.meets)) db.meets = [];
  db.askOpen = !!db.askOpen; db.seasonOff = !!db.seasonOff;
  if (typeof db.idqr !== "string") db.idqr = "";
  /* CHANGED: "team" added so the lead admin can turn The Team section on and off */
  /* CHANGED: "swaps" added so the lead admin can turn Swaps on and off from Home */
  /* CHANGED: "write" added so the lead admin can turn the "Write with Us" tab in the Times on and off */
  db.joinOff = { home: !!(db.joinOff && db.joinOff.home), times: !!(db.joinOff && db.joinOff.times), team: !!(db.joinOff && db.joinOff.team), swaps: !!(db.joinOff && db.joinOff.swaps), write: !!(db.joinOff && db.joinOff.write) };
  if (!Array.isArray(db.mods)) db.mods = [];
  /* CHANGED: credits (written by, art, layout, cover, review, published, operations) are now lists so a piece can have more than one person. Old single ids become one-person lists. */
  [...db.tposts, ...db.flipbooks].forEach(x => ["by", "art", "layout", "cpub", "ops", "cover", "review"].forEach(f => { x[f] = Array.isArray(x[f]) ? x[f] : x[f] ? [x[f]] : []; }));
  /* CHANGED: Fresh picks are now a list. An old single pick becomes one live item (fixed id so it can be archived or deleted). */
  if (!Array.isArray(db.picks)) db.picks = [];
  if (!db.picks.length && db.pick && db.pick.media) db.picks.push({ id: "legacy", type: db.pick.type, media: db.pick.media, note: db.pick.note || "", status: "live", ts: Date.now() });
  syncPick(db);
  db.polls.forEach(l => { if (l.kind === "thisthat" && !l.pairs) { l.pairs = [l.options]; Object.keys(l.votes).forEach(u => { l.votes[u] = { 0: l.votes[u] }; }); l.options = []; } });
  return { db, raw };
}
async function save(db, raw) {
  const now = {};
  PIECES.forEach((k, i) => {
    const v = k === "meta" ? Object.fromEntries(META.map(m => [m, db[m]])) : db[k];
    const p = pack(v);
    if (p !== raw[i]) { now["tg:" + k] = p; raw[i] = p; }
  });
  if (Object.keys(now).length) await redis.mset(now);
}

/* CHANGED: scheduled publishing was removed. Times pieces and flipbooks are either a draft or published. */

/* CHANGED: "Internet" added so it matches the category list on the site */
const TYPES = ["Movie","Documentary","Book","Game","Show","Anime","Music","Musical","Internet","Other"];
/* Party types (Parties tab in Lists) */
const PARTY_TYPES = ["Watch party 🎬", "Listening party 🎧", "Read-along 📚", "Game night 🎮", "Other 🎉"];
const TOPK = ["movies","albums","books","shows","games","other"];
/* CHANGED: team badge names */
const CREW_TEAMS = ["Core Team", "Editorial", "Community and Engagement", "Creatives and Publishing"];
const TSEC = ["movies", "books", "games", "music", "culture", "magazine"];
const TROLES = ["publisher", "writer", "artist", "operations", "publication"];
/* CHANGED: more Times types */
const TKINDS = ["Article", "Analysis", "Explainer", "Listicle", "Review", "Essay", "Recommendation"];
/* NEW: pitch statuses a reviewer can set (a pitch with no status counts as pending / waiting) */
const PITCH_STATUS = ["pending", "review", "accepted", "declined"];
/* Seasonal event types: awards predictions, Wrapped (year in review), horror week, anything else */
const EVENT_KINDS = ["predictions", "wrapped", "horror", "secretsanta", "bestof", "trivia", "resolutions", "valentines", "pride", "womens", "cozy", "spring", "summer", "fall", "custom"];
const DAY = 864e5;
/* CHANGED: activity status. No status = live, so old items keep working.
   "draft" = admins only. "archived" = hidden from Home (and from members, except archived prompts, which stay linked from old replies). */
const stOf = x => (x && (x.status === "draft" || x.status === "archived") ? x.status : "live");
const isLive = x => stOf(x) === "live";
const pollReady = l => l.kind === "thisthat"
  ? (l.pairs || []).length >= 3 && l.pairs.length <= 9 && l.pairs.every(p => p[0] && p[1])
  : (l.options || []).length >= 2;
const syncPick = db => {
  const l = db.picks.filter(isLive).sort((a, b) => b.ts - a.ts)[0];
  db.pick = l ? { type: l.type, media: l.media, note: l.note || "" } : null;
};
/* CHANGED: warning reasons renamed ("Not kind" is now "Unkind behavior", "Crime" is now "Illegal content").
   REASON_OLD keeps older screens that still send the old names working. */
const REASONS = ["Spoiler", "Copying", "Unkind behavior", "Illegal content"];
const REASON_OLD = { "Not kind": "Unkind behavior", "Crime": "Illegal content" };
/* Report reasons shown to members. "Others" needs a short written detail. REASONS above is still used by the admin warning. */
const REPORT_REASONS = ["Spoiler", "Plagiarism", "Bullying or harassment", "Others"];
const ADMINS = (process.env.ADMIN_HANDLE || "").split(/[,\s]+/).map(x => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
const isAdminHandle = h => ADMINS.includes(h);
const isAdminU = (db, u) => !!(u && (isAdminHandle(u.handle) || db.admins.includes(u.id)));
const isModU = (db, u) => !!(u && db.mods.includes(u.id));
const rolesOf = (db, id) => (id && Array.isArray(db.core[id]) ? db.core[id] : []);
const tRolesOf = (db, id) => (id && Array.isArray(db.tstaff[id]) ? db.tstaff[id] : []);

/* BACKUP: list of every photo id the site uses (post photos, Times photos, flipbook pages, member ID photos, QR). */
const imgIdsOf = db => [...new Set([
  ...db.posts.map(p => p.img), ...db.features.map(f => f.img), ...db.tposts.map(p => p.img),
  ...db.flipbooks.flatMap(f => f.pages || []), ...db.users.map(u => u.idpic), db.idqr
].filter(x => typeof x === "string" && x))];

/* Guess the title: compare answers ignoring capitals, accents, spaces, punctuation and a leading "the / a / an" */
const normGuess = s => String(s == null ? "" : s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().replace(/^(the|a|an)\s+/, "").replace(/[^a-z0-9\u0400-\uffff]/g, "");
const TRIES = 5;

class E extends Error {}
const bad = m => { throw new E(m); };
const sha = s => createHash("sha256").update(String(s)).digest("hex");
/* Anonymous questions: only this one-way code is kept, never the member id */
const askHash = id => sha("ask:" + id);
const id8 = () => randomUUID().replace(/-/g, "").slice(0, 10);
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);
const hashPw = pw => { const s = randomBytes(16).toString("hex"); return s + ":" + scryptSync(pw, s, 32).toString("hex"); };
const checkPw = (pw, h) => {
  if (!h) return false;
  const [s, x] = h.split(":");
  const a = scryptSync(String(pw || ""), s, 32), b = Buffer.from(x, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
};
const emailOk = e => e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const fresh = () => ({ users: [], posts: [], lists: [], msgs: [], clubs: [], cmsgs: [], features: [], core: {}, crew: {}, tstaff: {}, tposts: [], pitches: [], subs: [], flipbooks: [], pitchOpen: false, subOpen: false, issues: [], idOn: false, idqr: "", legal: {}, asks: [], askOpen: false, swaps: [], events: [], takes: [], guesses: [], challenges: [], meets: [], joinOff: { home: false, times: false, team: false, swaps: false, write: false }, admins: [], mods: [], banner: null, about: null, times: null, prompts: [], polls: [], bingos: [], reposts: [], reports: [], pick: null, picks: [], suspended: [], sessions: {}, resets: {}, fails: {} });
const U = (db, id) => db.users.find(u => u.id === id);
const TP = (db, id) => db.tposts.find(x => x.id === id) || db.flipbooks.find(x => x.id === id) || bad("Piece not found");

/* Zine issues: only Editorial (admins, Editorial Team roles or the Editorial badge) can write an issue.
   Cover by = Creatives and Publishing badge. Review by = Editorial. */
const isEditorial = (db, id) => !!id && (isAdminU(db, U(db, id)) || rolesOf(db, id).length > 0 || db.crew[id] === "Editorial");
const isCreative = (db, id) => !!id && db.crew[id] === "Creatives and Publishing";
/* CHANGED: a credit can hold up to 6 people. Returns a clean list of ids and checks each one with ok(). */
function creditList(db, v, ok, msg) {
  const l = [...new Set((Array.isArray(v) ? v : [v]).map(x => clip(x, 20)).filter(Boolean))].slice(0, 6);
  l.forEach(x => { if (!U(db, x) || !ok(x)) bad(msg); });
  return l;
}
function zineExtra(db, d, on) {
  if (!on) return { issue: "", cover: [], review: [] };
  const issue = clip(d.issue, 20);
  if (issue && !db.issues.some(i => i.id === issue)) bad("That issue does not exist");
  const cover = creditList(db, d.cover, x => isCreative(db, x), "Cover by must be someone from Creatives and Publishing");
  const review = creditList(db, d.review, x => isEditorial(db, x), "Review by must be someone from Editorial");
  return { issue, cover, review };
}

/* Photos (16:9 jpeg) for Feature Picks pieces and featured posts.
   New photo (d.data) replaces the old one. No d.keepImg means "remove the photo". */
async function putImg(old, d) {
  if (typeof d.data === "string" && d.data) {
    const mm = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(d.data);
    if (!mm || d.data.length > 700000) bad("That photo could not be used. Try another one.");
    const nid = id8() + id8();
    await redis.set("tg:img:" + nid, mm[1]);
    if (old) await redis.del("tg:img:" + old);
    return nid;
  }
  if (!d.keepImg && old) { await redis.del("tg:img:" + old); return ""; }
  return old || "";
}

/* Pitch box: reviewers (admins, Times publishers, Editorial editors) can see, edit, send back and delete.
   Pitchers are reviewers, Times writers, Editorial/Team badge holders, or every member when the lead admin opens it. */
const canReviewPitch = (db, id) => !!id && (isAdminU(db, U(db, id)) || tRolesOf(db, id).includes("publisher") || rolesOf(db, id).includes("editor"));
/* Team members (reviewers, Editorial, Times staff, team badge holders) do not pitch or submit. They review.
   Everyone else (non-team members) can pitch or submit only while the lead admin has that box turned on. */
const isTeam = (db, id) => !!id && (canReviewPitch(db, id) || rolesOf(db, id).length > 0 || tRolesOf(db, id).length > 0 || !!db.crew[id]);
/* The lead admin (the ADMIN_HANDLE set in Vercel) can always pitch and submit, even when the boxes are off. */
const isLeadU = (db, id) => !!id && !!U(db, id) && isAdminHandle(U(db, id).handle);
const canPitch = (db, id) => !!id && (isLeadU(db, id) || (!isTeam(db, id) && !!db.pitchOpen));
/* Submission box: same rules as pitches, with its own on/off switch. Reviewers always see the box. */
const canReviewSub = canReviewPitch;
const canSubmit = (db, id) => !!id && (isLeadU(db, id) || (!isTeam(db, id) && !!db.subOpen));

function cleanTop(t) {
  const o = {};
  TOPK.forEach(k => { const a = Array.isArray(t && t[k]) ? t[k] : []; o[k] = [0, 1, 2, 3].map(i => clip(a[i], 160)); });
  return o;
}
function cleanIg(d) {
  let i = clip(d.insta, 100).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[\/?].*$/, "");
  if (i && !/^[A-Za-z0-9._]{1,30}$/.test(i)) bad("Instagram name can only have letters, numbers, dots and underscores");
  const links = (Array.isArray(d.links) ? d.links : []).slice(0, 2).map(x => clip(x, 200)).map(x => (x && !/^https?:\/\//i.test(x) ? "https://" + x : x));
  links.forEach(x => { if (x) { try { new URL(x); } catch (e) { bad("One of your links is not valid"); } } });
  while (links.length < 2) links.push("");
  return { insta: i, igPrivate: !!d.igPrivate, links };
}
function cleanPost(d, draft) {
  let type = clip(d.type, 20), media = clip(d.media, 80), title = clip(d.title, 100), text = clip(d.text, 10000);
  if (draft) {
    if (!TYPES.includes(type)) type = "Other";
    if (!title) bad("Add a headline to save a draft");
  } else {
    if (!TYPES.includes(type)) bad("Pick a media type");
    if (!media || !title || !text) bad("Add a media title, headline and review first");
  }
  const r = parseInt(d.rating, 10);
  return { type, media, title, text, rating: r >= 1 && r <= 5 ? r : 0, spoiler: !!d.spoiler };
}
function cleanFeature(d) {
  const title = clip(d.title, 120), dek = clip(d.dek, 200), tag = clip(d.tag, 30), text = clip(d.text, 20000);
  const type = TYPES.includes(clip(d.type, 20)) ? clip(d.type, 20) : "", media = clip(d.media, 80);
  if (!title || !text) bad("Add a headline and the article text first");
  return { title, dek, tag, text, type, media: type ? media : "" };
}
const parseStaff = v => String(v == null ? "" : v).split(/\n/).map(l => l.split("|")).map(p => ({ name: clip(p[0], 60), role: clip(p.slice(1).join("|"), 60) })).filter(x => x.name).slice(0, 40);
const cleanPron = d => clip(Array.isArray(d.pronouns) ? d.pronouns.join(" / ") : d.pronouns, 30);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/* CHANGED: thatShares added (This or that answers a member chose to share on their profile) */
const pub = (u, viewer) => ({
  id: u.id, name: u.name, handle: u.handle, bio: u.bio, avatar: u.avatar, following: u.following, top: u.top, pronouns: Array.isArray(u.pronouns) ? u.pronouns.join(" / ") : (u.pronouns || ""), bingoShares: u.bingoShares || [], thatShares: u.thatShares || [], resCards: resShown(u),
  insta: viewer === u.id || !u.igPrivate ? u.insta : "", igPrivate: u.igPrivate, links: u.links, watch: u.watch,
  ...(viewer === u.id ? { idtop: u.idtop || "", idpic: u.idpic || "", joined: u.joined || 0 } : {})
});
function blockedSet(db, uid) {
  const s = new Set();
  if (!uid) return s;
  db.users.forEach(u => { if (u.id === uid) u.blocked.forEach(x => s.add(x)); else if (u.blocked.includes(uid)) s.add(u.id); });
  return s;
}
function addPeople(db, c, uid, ids) {
  const bs = blockedSet(db, uid);
  (Array.isArray(ids) ? ids : []).slice(0, 60).forEach(x => {
    if (typeof x !== "string" || c.members.includes(x) || bs.has(x) || !U(db, x) || c.members.length >= 50) return;
    c.members.push(x);
  });
}
function clubMsgs(db, cid, uid) {
  const bs = blockedSet(db, uid);
  return db.cmsgs.filter(x => x.club === cid && !bs.has(x.by)).sort((a, b) => a.ts - b.ts).slice(-200);
}
function note(db, to, kind, from, pid) {
  const u = U(db, to);
  if (!u || to === from) return;
  u.notes.unshift({ id: id8(), kind, from, pid, ts: Date.now(), read: false });
  if (u.notes.length > 100) u.notes.length = 100;
}
function mentions(db, text, from, pid) {
  const seen = new Set();
  String(text).replace(/@([a-z0-9_]{3,20})/gi, (m, h) => {
    h = h.toLowerCase();
    if (seen.has(h)) return m;
    seen.add(h);
    const u = db.users.find(x => x.handle === h);
    if (u) note(db, u.id, "mention", from, pid);
    return m;
  });
}
function newSession(db, uid) {
  const now = Date.now();
  Object.keys(db.sessions).forEach(k => { if (now - db.sessions[k].ts > 90 * DAY) delete db.sessions[k]; });
  const t = randomBytes(32).toString("hex");
  db.sessions[sha(t)] = { uid, ts: now };
  return t;
}
const dropSessions = (db, uid) => Object.keys(db.sessions).forEach(k => { if (db.sessions[k].uid === uid) delete db.sessions[k]; });

function statsOf(db) {
  const now = Date.now(), W = 8, WEEK = 7 * DAY, wk = t => Math.floor((now - t) / WEEK);
  const posts = Array(W).fill(0), members = Array(W).fill(0), cats = {};
  let totalPosts = 0, comments = 0, likes = 0;
  db.posts.forEach(p => {
    if (p.draft) return;
    totalPosts++;
    comments += (p.comments || []).length;
    likes += (p.likedBy || []).length;
    const k = wk(p.ts);
    if (k >= 0 && k < W) posts[W - 1 - k]++;
    if (now - p.ts < 30 * DAY) { const c = cats[p.type] || (cats[p.type] = { p: 0, c: 0, l: 0 }); c.p++; c.c += (p.comments || []).length; c.l += (p.likedBy || []).length; }
  });
  db.users.forEach(u => { if (!u.joined) return; const k = wk(u.joined); if (k >= 0 && k < W) members[W - 1 - k]++; });
  return { weeks: W, posts, members, cats, totalPosts, comments, likes, reports: db.reports.length, totalMembers: db.users.length };
}

function out(db, uid, extra) {
  const me = uid ? U(db, uid) : null, bs = blockedSet(db, uid);
  const admin = isAdminU(db, me), owner = !!(me && isAdminHandle(me.handle)), mod = isModU(db, me);
  const canTimes = !!(me && (admin || tRolesOf(db, me.id).includes("publisher")));
  /* NEW: team-only Times pieces and flipbooks are only sent to team members (admins, reviewers, Editorial, Times staff, badge holders) */
  const teamView = !!(me && (admin || isTeam(db, me.id)));
  const resEv = new Set(db.events.filter(e => e.kind === "resolutions").map(e => e.id));
  const posts = db.posts.filter(p => !bs.has(p.by) && (!p.draft || p.by === uid) && !(p.evShare && resEv.has(p.event) && !resAgeOk(p.ts))).sort((a, b) => b.ts - a.ts).map(p => ({
    ...p,
    likedBy: p.likedBy.filter(x => !bs.has(x)),
    comments: p.comments.map(c => bs.has(c.by) ? { hidden: true, replies: [] }
      : { ...c, likedBy: (c.likedBy || []).filter(x => !bs.has(x)), replies: (c.replies || []).map(r => bs.has(r.by) ? { hidden: true } : r) })
  }));
  const myRoles = me ? rolesOf(db, me.id) : [];
  const isCore = !!(me && (admin || myRoles.length));
  const isEditor = !!(me && (admin || myRoles.includes("editor")));
  const canWrite = !!(me && (admin || myRoles.includes("writer")));
  const seeF = f => isEditor || (me && f.by === me.id) || (f.status === "published" && !bs.has(f.by));
  const features = db.features.filter(seeF).sort((a, b) => (b.publishedAt || b.ts) - (a.publishedAt || a.ts));
  const r = {
    features, isCore, isEditor, canWrite, core: admin ? db.core : {}, owner, mod, admins: owner ? db.admins : [], mods: owner ? db.mods : [],
    db: {
      profiles: db.users.map(u => ({ ...pub(u, uid), warned: admin && u.warned ? u.warned : 0, crew: db.crew[u.id] ? String(db.crew[u.id]) : "", edt: isEditorial(db, u.id), cre: isCreative(db, u.id) })), posts,
      reposts: db.reposts.filter(r => !bs.has(r.by) && posts.some(p => p.id === r.pid && !p.draft)),
      lists: db.lists.filter(l => !bs.has(l.by)).sort((a, b) => b.ts - a.ts).map(l => ({
        ...l,
        comments: (l.comments || []).map((c, i) => ({ ...c, i })).filter(c => !bs.has(c.by))
      })),
      /* CHANGED: pick is the newest LIVE one. Only the lead admin gets the full list (drafts, archived). */
      pick: db.pick || null,
      picks: owner ? db.picks.slice().sort((a, b) => b.ts - a.ts).map(k => ({ ...k, status: stOf(k) })) : [],
      /* CHANGED: an announcement can be hidden from visitors who are not logged in (pub === false) */
      banner: db.banner && (uid || db.banner.pub !== false) ? db.banner : null,
      about: db.about || null,
      legal: db.legal || {},
      /* Ask the Team: unanswered questions are only sent to the team and to the person who asked. The asker code is never sent. */
      asks: (() => {
        const rv = !!(me && canReviewPitch(db, me.id)), h = uid ? askHash(uid) : "";
        return db.asks.filter(q => q.a || rv || (h && q.h === h)).slice().sort((x, y) => y.ts - x.ts)
          .map(q => ({ id: q.id, q: q.q, a: q.a || "", ts: q.ts, at: q.at || 0, ab: q.ab || "", mine: !!h && q.h === h }));
      })(),
      askOpen: !!db.askOpen, seasonOff: !!db.seasonOff,
      swaps: db.swaps.filter(s => !bs.has(s.by)).slice().sort((x, y) => y.ts - x.ts).map(s => ({
        ...s,
        recs: (s.recs || []).filter(r => !bs.has(r.by)).map(r => ({ ...r, likedBy: (r.likedBy || []).filter(x => !bs.has(x)) }))
      })),
      /* Seasonal events: drafts are only sent to admins */
      events: db.events.filter(k => admin || stOf(k) !== "draft").slice().sort((a, b) => b.ts - a.ts).map(k => { const { x, ...rest } = k; return { ...rest, status: stOf(k), f: evView(k, uid, admin) }; }),
      /* Hot takes and Fresh takes (unpopular opinions): only the counts and my own vote are sent, never who voted.
         Comments on a take are sent without the people on my block list. */
      takes: db.takes.filter(t => !bs.has(t.by)).slice().sort((a, b) => b.ts - a.ts).slice(0, 200).map(t => ({
        id: t.id, by: t.by, t: t.t, type: t.type, ts: t.ts, kind: t.kind === "fresh" ? "fresh" : "hot",
        a: (t.agree || []).filter(x => !bs.has(x)).length, d: (t.disagree || []).filter(x => !bs.has(x)).length,
        mine: uid ? ((t.agree || []).includes(uid) ? 1 : (t.disagree || []).includes(uid) ? -1 : 0) : 0,
        comments: (t.comments || []).filter(c => !bs.has(c.by)).map(c => ({ id: c.id, by: c.by, t: c.t, ts: c.ts, spoiler: !!c.spoiler }))
      })),
      /* Guess the title (a Home activity): drafts and archived puzzles are only sent to the writer and to admins.
         The answer is only sent to the person who wrote it, admins, people who solved it, or once it is closed. */
      guesses: db.guesses.filter(g => !bs.has(g.by) && (isLive(g) || admin || (uid && g.by === uid))).slice().sort((a, b) => b.ts - a.ts).slice(0, 150).map(g => {
        const solved = (g.solved || []).filter(x => !bs.has(x.by)), mySolved = !!uid && solved.some(x => x.by === uid);
        return { id: g.id, by: g.by, clue: g.clue, hint: g.hint || "", type: g.type, ts: g.ts, status: stOf(g), edited: !!g.edited, closed: !!g.closed, solved, tries: uid ? (g.tries && g.tries[uid]) || 0 : 0, left: TRIES, players: Object.keys(g.tries || {}).length, mySolved, answer: (g.closed || mySolved || admin || (uid && g.by === uid)) ? g.answer : "" };
      }),
      /* Parties: watch parties, listening parties, read-alongs, game nights */
      meets: db.meets.filter(x => !bs.has(x.by)).slice().sort((a, b) => a.at - b.at).slice(-150).map(x => {
        const c = db.clubs.find(k => k.id === x.club);
        return {
          id: x.id, by: x.by, title: x.title, type: x.type, at: x.at, note: x.note || "", ts: x.ts,
          clubName: c ? c.name : "",
          going: (x.going || []).filter(k => !bs.has(k)),
          comments: (x.comments || []).map((c2, i) => ({ ...c2, i })).filter(c2 => !bs.has(c2.by))
        };
      }),
      /* Challenges: drafts and archived ones are only sent to admins */
      challenges: db.challenges.filter(c => admin || isLive(c)).slice().sort((a, b) => b.ts - a.ts).map(c => {
        const pr = c.prog || {};
        return { id: c.id, title: c.title, desc: c.desc || "", goal: c.goal, unit: c.unit || "", status: stOf(c), ts: c.ts, joined: Object.keys(pr).length, done: Object.values(pr).filter(v => v >= c.goal).length, mine: uid && pr[uid] !== undefined ? pr[uid] : -1 };
      }),
      times: db.times || null,
      /* CHANGED: Times drafts are only sent to publishers and admins. NEW: team-only pieces are only sent to the team. */
      tposts: db.tposts.filter(x => (!x.draft || canTimes) && (!x.teamOnly || teamView)).slice().sort((x, y) => y.ts - x.ts).map(({ pub, ...p }) => ({
        ...p,
        likedBy: (p.likedBy || []).filter(x => !bs.has(x)),
        comments: (p.comments || []).map(c => bs.has(c.by) ? { hidden: true, replies: [] }
          : { ...c, replies: (c.replies || []).map(r => bs.has(r.by) ? { hidden: true } : r) })
      })),
      tstaff: admin || canTimes ? db.tstaff : {},
      canTimes,
      /* Zine issues (written by Editorial) */
      issues: db.issues.slice().sort((a, b) => b.ts - a.ts),
      canIssue: !!(me && isEditorial(db, me.id)),
      idOn: !!db.idOn,
      idqr: db.idqr || "",
      flipbooks: db.flipbooks.filter(x => (!x.draft || canTimes) && (!x.teamOnly || teamView)).slice().sort((x, y) => y.ts - x.ts).map(p => ({
        ...p,
        likedBy: (p.likedBy || []).filter(x => !bs.has(x)),
        comments: (p.comments || []).map(c => bs.has(c.by) ? { hidden: true, replies: [] }
          : { ...c, replies: (c.replies || []).map(r => bs.has(r.by) ? { hidden: true } : r) })
      })),
      /* Pitch box */
      canPitch: me ? canPitch(db, me.id) : !!db.pitchOpen, /* visitors who are not logged in can pitch while the box is open */
      canReviewPitch: !!(me && canReviewPitch(db, me.id)),
      pitchOpen: !!db.pitchOpen,
      /* Submission box */
      subOpen: !!db.subOpen,
      canSubmit: !!(me && canSubmit(db, me.id)),
      canReviewSub: !!(me && canReviewSub(db, me.id)),
      subs: !me ? [] : db.subs.filter(p => canReviewSub(db, me.id) || p.by === me.id).sort((a, b) => b.ts - a.ts),
      joinOff: db.joinOff,
      pitches: !me ? [] : db.pitches.filter(p => canReviewPitch(db, me.id) || p.by === me.id).sort((a, b) => b.ts - a.ts),
      /* CHANGED: drafts and archived bingo cards, polls and drafts of prompts are only sent to admins */
      bingos: db.bingos.filter(l => admin || isLive(l)).sort((a, b) => b.ts - a.ts).map(l => ({ id: l.id, title: l.title, cells: l.cells, ts: l.ts, status: stOf(l), marks: uid && l.marks[uid] ? l.marks[uid] : [] })),
      prompts: db.prompts.filter(k => admin || stOf(k) !== "draft").sort((a, b) => b.ts - a.ts).map(k => ({ ...k, status: stOf(k) })),
      polls: db.polls.filter(l => admin || isLive(l)).sort((a, b) => b.ts - a.ts).map(l => {
        if (l.kind === "thisthat") {
          const pairs = l.pairs.map((pr, i) => {
            let na = 0, nb = 0;
            Object.values(l.votes).forEach(v => { if (v && v[i] === 0) na++; else if (v && v[i] === 1) nb++; });
            return { a: pr[0], b: pr[1], na, nb };
          });
          const mv = uid && l.votes[uid] && typeof l.votes[uid] === "object" ? l.votes[uid] : {};
          return { id: l.id, q: l.q, kind: l.kind, closed: !!l.closed, status: stOf(l), ts: l.ts, options: [], pairs, mine: l.pairs.map((_, i) => (mv[i] === 0 || mv[i] === 1 ? mv[i] : -1)) };
        }
        const n = l.options.map(() => 0);
        Object.values(l.votes).forEach(v => { if (typeof v === "number" && n[v] !== undefined) n[v]++; });
        return { id: l.id, q: l.q, kind: l.kind, closed: !!l.closed, status: stOf(l), ts: l.ts, options: l.options.map((t, i) => ({ t, n: n[i] })), mine: uid && typeof l.votes[uid] === "number" ? l.votes[uid] : -1 };
      })
    },
    clubs: db.clubs.filter(c => !!uid && c.members.includes(uid)).sort((a, b) => b.ts - a.ts).map(c => ({
      id: c.id, name: c.name, emoji: c.emoji, desc: c.desc, by: c.by, ts: c.ts, n: c.members.length, joined: true, m: c.members
    })),
    cmsgs: [],
    me: me ? me.id : null, msgs: [], notes: [], blocked: [], email: "", admin, reports: [], suspended: []
  };
  if (me) {
    r.msgs = db.msgs.filter(m => (m.from === uid || m.to === uid) && !bs.has(m.from === uid ? m.to : m.from)).sort((a, b) => a.ts - b.ts);
    r.notes = me.notes.filter(n => !bs.has(n.from));
    r.blocked = me.blocked.map(x => U(db, x)).filter(Boolean).map(u => pub(u, uid));
    r.email = me.email;
    if (admin || mod) r.reports = db.reports;
    if (admin || mod) r.stats = statsOf(db);
    if (owner || mod) r.suspended = db.suspended;
    if (owner) {
      r.members = db.users.map(u => ({ id: u.id, email: u.email || "", joined: u.joined || 0, everSuspended: !!u.everSuspended || db.suspended.includes(u.id), insta: u.insta || "" }));
    }
  }
  return { ...r, ...extra };
}

async function sendMail(to, subject, text, html) {
  const user = (process.env.GMAIL_USER || "").trim(), pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("Email is not set up. Add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel, then redeploy.");
  if (!to) throw new Error("No email address to send to");
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
  await t.sendMail({ from: `Tangerine Takes <${user}>`, to, subject, text, html });
}
const sendReset = (to, link) => sendMail(to, "Reset your Tangerine Takes password",
  `Someone asked to reset your password.\n\nOpen this link within 1 hour to choose a new one:\n${link}\n\nIf this was not you, ignore this email.`,
  `<p>Someone asked to reset your password.</p><p><a href="${link}">Choose a new password</a> (valid for 1 hour)</p><p>If this was not you, ignore this email.</p>`);

async function run(req, res) {
  if (req.method === "GET" && req.query && req.query.img) {
    const iid = String(req.query.img).replace(/[^a-z0-9]/gi, "").slice(0, 20);
    try {
      const b64 = iid ? await redis.get("tg:img:" + iid) : null;
      if (!b64 || typeof b64 !== "string") { res.status(404).end(); return; }
      res.setHeader("content-type", "image/jpeg");
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
      res.status(200).send(Buffer.from(b64, "base64"));
    } catch (e) { console.error("Image error:", e.message); res.status(500).end(); }
    return;
  }
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const send = o => res.status(200).send(JSON.stringify(o));
  if (req.method !== "POST") return send({ error: "Bad request" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { return send({ error: "Bad request" }); } }
  if (!body || typeof body !== "object") return send({ error: "Bad request" });
  const a = String(body.a || ""), d = body.d && typeof body.d === "object" ? body.d : {};
  const origin = "https://tangerinetakes.vercel.app";

  let loaded;
  try { loaded = await load(); } catch (e) { console.error("Storage error:", e.message); return send({ error: "Storage is not set up yet" }); }
  const { db, raw } = loaded;

  const auth = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  let uid = null;
  const sess = auth && db.sessions[sha(auth)];
  if (sess && Date.now() - sess.ts < 90 * DAY) {
    const u = U(db, sess.uid);
    if (u && !db.suspended.includes(u.id)) uid = u.id;
  }
  const extra = {};
  const mails = [];
  const F = id => db.features.find(f => f.id === id) || bad("Piece not found");
  let dirty = (a !== "state" && a !== "read" && a !== "club" && a !== "tpage" && a !== "tpagedrop");
  const C = id => db.clubs.find(c => c.id === id) || bad("Club not found");
  const me = () => (uid && U(db, uid)) || bad("Log in first");
  const P = id => db.posts.find(p => p.id === id) || bad("Post not found");
  const isAdmin = () => isAdminU(db, uid && U(db, uid));
  const isOwner = () => { const m = uid && U(db, uid); return !!(m && isAdminHandle(m.handle)); };
  const isEditor = () => isAdmin() || rolesOf(db, uid).includes("editor");

  try {
    switch (a) {
      case "state": break;

      case "signup": {
        const name = clip(d.name, 30), handle = clip(d.handle, 20).toLowerCase().replace(/^@/, "");
        const email = clip(d.email, 120).toLowerCase(), pw = String(d.pw || "");
        if (!name) bad("Add a display name");
        if (!/^[a-z0-9_]{3,20}$/.test(handle)) bad("Username needs 3 to 20 letters, numbers or underscores");
        if (pw.length < 6 || pw.length > 100) bad("Password needs at least 6 characters");
        if (!emailOk(email)) bad("Enter a valid email");
        if (db.users.some(u => u.handle === handle)) bad("That username is taken");
        if (db.users.some(u => u.email === email)) bad("That email already has an account");
        const u = {
          id: id8(), name, handle, email, pw: hashPw(pw), bio: clip(d.bio, 160), avatar: clip(d.avatar, 8) || "🍊",
          joined: Date.now(), following: [], top: cleanTop(d.top), pronouns: cleanPron(d), ...cleanIg(d), watch: [], blocked: [], notes: []
        };
        db.users.push(u);
        uid = u.id; extra.token = newSession(db, u.id);
        break;
      }

      case "login": {
        const who = clip(d.handle, 120).toLowerCase().replace(/^@/, ""), key = sha(who), f = db.fails[key];
        if (f && f.until && f.until > Date.now()) bad("Too many tries. Wait a few minutes and try again.");
        const u = db.users.find(x => x.handle === who || x.email === who);
        if (!u || !checkPw(d.pw, u.pw)) {
          const n = ((f && f.n) || 0) + 1;
          db.fails[key] = n >= 8 ? { n: 0, until: Date.now() + 10 * 60000 } : { n, until: 0 };
          await save(db, raw);
          bad("Wrong username/email or password");
        }
        if (db.suspended.includes(u.id)) bad("This account has been suspended");
        delete db.fails[key];
        uid = u.id; extra.token = newSession(db, u.id);
        break;
      }

      case "logout": if (auth) delete db.sessions[sha(auth)]; uid = null; extra.token = ""; break;

      case "publish": {
        const m = me(), draft = !!d.draft, p = cleanPost(d, draft);
        if (!draft && !p.rating) bad("Pick a star rating first");
        const post = { id: id8(), by: m.id, ...p, ts: Date.now(), likedBy: [], comments: [] };
        if (draft) post.draft = true;
        const pr = d.prompt && db.prompts.find(x => x.id === d.prompt);
        if (pr) post.prompt = pr.id;
        /* Seasonal event tag: only a live event that is not a Wrapped event */
        const ev = d.event && db.events.find(x => x.id === d.event && isLive(x) && x.kind !== "wrapped");
        if (ev) post.event = ev.id;
        db.posts.push(post);
        if (!draft) {
          if (d.wid) m.watch = m.watch.filter(w => w.id !== d.wid);
          mentions(db, post.text, m.id, post.id);
        }
        break;
      }
      case "editpost": {
        const m = me(), p = P(d.id);
        const editorOnFeatured = p.by !== m.id && (!!p.featured || !!(p.fInvite && p.fInvite.accepted)) && isEditor();
        if (p.by !== m.id && !editorOnFeatured) bad("You can only edit your own posts");
        const keepDraft = !!p.draft && !!d.draft;
        const n = cleanPost(d, keepDraft);
        if (p.draft && !keepDraft && !(n.rating || p.rating)) bad("Pick a star rating first");
        Object.assign(p, { type: n.type, media: n.media, title: n.title, text: n.text, spoiler: n.spoiler, rating: n.rating || p.rating });
        /* Photo (16:9) only for posts that are in Feature Picks or have accepted the invite */
        if (p.featured || (p.fInvite && p.fInvite.accepted)) {
          p.img = await putImg(p.img, d);
          const ft = clip(d.ftag, 20);
          p.ftag = ["Article", "Essay", "Review", "Recommendation", "Post"].includes(ft) ? ft : "";
        }
        if (p.draft && !keepDraft) { delete p.draft; p.ts = Date.now(); mentions(db, p.text, m.id, p.id); }
        else if (!p.draft && !editorOnFeatured && !p.featured) p.edited = true;
        if (editorOnFeatured) note(db, p.by, "featedit", m.id, p.id);
        break;
      }
      case "delete": {
        const m = me(), p = P(d.id);
        if (p.by !== m.id && !isAdmin()) bad("Not allowed");
        if (p.img) { try { await redis.del("tg:img:" + p.img); } catch (e) { console.error(e.message); } }
        db.posts = db.posts.filter(x => x.id !== p.id);
        db.reports = db.reports.filter(r => r.pid !== p.id);
        db.reposts = db.reposts.filter(r => r.pid !== p.id);
        break;
      }
      case "repost": {
        const m = me(), p = P(d.id);
        if (p.draft) bad("Drafts cannot be reposted");
        if (p.by === m.id) bad("You cannot repost your own post");
        if (blockedSet(db, m.id).has(p.by)) bad("Not allowed");
        const i = db.reposts.findIndex(r => r.pid === p.id && r.by === m.id);
        if (i >= 0) db.reposts.splice(i, 1);
        else { db.reposts.push({ id: id8(), pid: p.id, by: m.id, ts: Date.now() }); note(db, p.by, "repost", m.id, p.id); }
        break;
      }
      case "like": {
        const m = me(), p = P(d.id), i = p.likedBy.indexOf(m.id);
        if (i >= 0) p.likedBy.splice(i, 1); else { p.likedBy.push(m.id); note(db, p.by, "like", m.id, p.id); }
        break;
      }
      case "comment": {
        const m = me(), p = P(d.id), t = clip(d.t, 300);
        if (!t) bad("Write a comment first");
        /* CHANGED: a comment can be marked as containing spoilers */
        p.comments.push({ by: m.id, t, ts: Date.now(), replies: [], ...(d.spoiler ? { spoiler: true } : {}) });
        note(db, p.by, "comment", m.id, p.id); mentions(db, t, m.id, p.id);
        break;
      }
      /* CHANGED: like / unlike a comment (the list of who liked is shown when the count is tapped) */
      case "clike": {
        const m = me(), p = P(d.id), c = p.comments[+d.i];
        if (!c) bad("Comment not found");
        if (blockedSet(db, m.id).has(c.by)) bad("Not allowed");
        c.likedBy = c.likedBy || [];
        const k = c.likedBy.indexOf(m.id);
        if (k >= 0) c.likedBy.splice(k, 1); else c.likedBy.push(m.id);
        break;
      }
      case "editcomment": {
        const m = me(), p = P(d.id), c = p.comments[+d.i], t = clip(d.t, 300);
        if (!c || c.by !== m.id) bad("You can only edit your own comments");
        if (!t) bad("Comment cannot be empty");
        c.t = t; c.edited = true;
        /* CHANGED: spoiler checkbox can be changed when editing */
        if (d.spoiler) c.spoiler = true; else delete c.spoiler;
        break;
      }
      case "delcomment": {
        const m = me(), p = P(d.id), c = p.comments[+d.i];
        if (!c) bad("Comment not found");
        if (c.by !== m.id && p.by !== m.id && !isAdmin()) bad("Not allowed");
        p.comments.splice(+d.i, 1);
        break;
      }
      case "reply": {
        const m = me(), p = P(d.id), c = p.comments[+d.i], t = clip(d.t, 300);
        if (!c) bad("Comment not found");
        if (!t) bad("Write a reply first");
        (c.replies = c.replies || []).push({ by: m.id, t, ts: Date.now() });
        note(db, c.by, "reply", m.id, p.id); mentions(db, t, m.id, p.id);
        break;
      }
      case "delreply": {
        const m = me(), p = P(d.id), c = p.comments[+d.i], r = c && (c.replies || [])[+d.j];
        if (!r) bad("Reply not found");
        if (r.by !== m.id && p.by !== m.id && !isAdmin()) bad("Not allowed");
        c.replies.splice(+d.j, 1);
        break;
      }
      case "follow": {
        const m = me(), t = U(db, d.id);
        if (!t || t.id === m.id) bad("Cannot follow that account");
        const i = m.following.indexOf(t.id);
        if (i >= 0) m.following.splice(i, 1); else { m.following.push(t.id); note(db, t.id, "follow", m.id); }
        break;
      }
      case "saveprofile": {
        const m = me(), name = clip(d.name, 30), handle = clip(d.handle, 20).toLowerCase().replace(/^@/, "");
        if (!name) bad("Display name cannot be empty");
        if (!/^[a-z0-9_]{3,20}$/.test(handle)) bad("Username needs 3 to 20 letters, numbers or underscores");
        if (db.users.some(u => u.id !== m.id && u.handle === handle) || (isAdminHandle(handle) && !isAdminHandle(m.handle))) bad("That username is taken");
        Object.assign(m, { name, handle, bio: clip(d.bio, 160), avatar: clip(d.avatar, 8) || m.avatar, top: cleanTop(d.top), pronouns: cleanPron(d), ...cleanIg(d) });
        break;
      }
      case "message": {
        const m = me(), t = clip(d.t, 1000), to = U(db, d.id);
        if (!to || to.id === m.id) bad("Cannot message that account");
        if (!t) bad("Write a message first");
        if (blockedSet(db, m.id).has(to.id)) bad("You cannot message this person");
        db.msgs.push({ id: id8(), from: m.id, to: to.id, t, ts: Date.now(), read: false }); if (db.msgs.length > 5000) db.msgs.splice(0, db.msgs.length - 5000);
        break;
      }
      case "read": {
        const m = me();
        db.msgs.forEach(x => { if (x.to === m.id && x.from === d.id && !x.read) { x.read = true; dirty = true; } });
        break;
      }
      case "delmessage": {
        const m = me(), x = db.msgs.find(k => k.id === d.id);
        if (!x || x.from !== m.id) bad("You can only delete your own messages");
        db.msgs = db.msgs.filter(k => k.id !== x.id);
        break;
      }
      case "newclub": {
        const m = me(), name = clip(d.name, 40);
        if (!name) bad("Give your club a name");
        if (db.clubs.filter(c => c.by === m.id).length >= 5) bad("You can create up to 5 clubs");
        if (db.clubs.length >= 300) bad("There are too many clubs right now");
        const c = { id: id8(), name, emoji: clip(d.emoji, 8) || "🍊", desc: clip(d.desc, 140), by: m.id, ts: Date.now(), members: [m.id] };
        addPeople(db, c, m.id, d.members);
        db.clubs.push(c); extra.club = c.id;
        break;
      }
      case "addmembers": {
        const m = me(), c = C(d.id);
        if (!c.members.includes(m.id)) bad("Only members can add people");
        addPeople(db, c, m.id, d.members);
        break;
      }
      case "kick": {
        const m = me(), c = C(d.id);
        if (c.by !== m.id && !isAdmin()) bad("Only the club owner can remove people");
        if (d.uid === c.by) bad("The owner cannot be removed");
        c.members = c.members.filter(x => x !== d.uid);
        break;
      }
      case "leaveclub": {
        const m = me(), c = C(d.id);
        if (c.by === m.id) bad("You own this club. Delete it instead.");
        c.members = c.members.filter(x => x !== m.id);
        break;
      }
      case "club": {
        const m = me(), c = C(d.id);
        if (!c.members.includes(m.id)) bad("Join this club first");
        extra.cmsgs = clubMsgs(db, c.id, uid);
        break;
      }
      case "sendclub": {
        const m = me(), c = C(d.id), t = clip(d.t, 500);
        if (!c.members.includes(m.id)) bad("Join this club first");
        if (!t) bad("Write a message first");
        db.cmsgs.push({ id: id8(), club: c.id, by: m.id, t, ts: Date.now() });
        const mine = db.cmsgs.filter(x => x.club === c.id);
        if (mine.length > 500) { const drop = new Set(mine.slice(0, mine.length - 500)); db.cmsgs = db.cmsgs.filter(x => !drop.has(x)); }
        extra.cmsgs = clubMsgs(db, c.id, uid);
        break;
      }
      case "delclubmsg": {
        const m = me(), c = C(d.club), x = db.cmsgs.find(k => k.id === d.id && k.club === c.id);
        if (!x) bad("Message not found");
        if (x.by !== m.id && c.by !== m.id && !isAdmin()) bad("Not allowed");
        db.cmsgs = db.cmsgs.filter(k => k !== x);
        extra.cmsgs = clubMsgs(db, c.id, uid);
        break;
      }
      case "delclub": {
        const m = me(), c = C(d.id);
        if (c.by !== m.id && !isAdmin()) bad("Not allowed");
        db.clubs = db.clubs.filter(x => x !== c);
        db.cmsgs = db.cmsgs.filter(x => x.club !== c.id);
        /* parties that belonged to this club become open to everyone */
        db.meets.forEach(x => { if (x.club === c.id) x.club = ""; });
        break;
      }
      case "readnotes": me().notes.forEach(n => { n.read = true; }); break;

      case "addwatch": {
        const m = me(), type = clip(d.type, 20), media = clip(d.media, 80);
        if (!TYPES.includes(type) || !media) bad("Add a title first");
        if (m.watch.length >= 100) bad("Your watchlist is full");
        m.watch.push({ id: id8(), type, media });
        break;
      }
      case "delwatch": { const m = me(); m.watch = m.watch.filter(w => w.id !== d.id); break; }

      case "savelist": {
        const m = me(), title = clip(d.title, 80);
        const items = (Array.isArray(d.items) ? d.items : []).map(x => clip(x, 100)).filter(Boolean).slice(0, 30);
        if (!title) bad("Add a title first");
        if (d.id) {
          const l = db.lists.find(x => x.id === d.id);
          if (!l || l.by !== m.id) bad("You can only edit your own lists");
          Object.assign(l, { title, items, edited: true, ...(d.kind === "playlist" || d.kind === "list" ? { kind: d.kind } : {}) });
        } else db.lists.push({ id: id8(), by: m.id, title, items, kind: d.kind === "playlist" ? "playlist" : "list", ts: Date.now(), comments: [] });
        break;
      }
      case "dellist": {
        const m = me(), l = db.lists.find(x => x.id === d.id);
        if (!l || (l.by !== m.id && !isAdmin())) bad("Not allowed");
        db.lists = db.lists.filter(x => x.id !== l.id);
        break;
      }
      case "lcomment": {
        const m = me(), l = db.lists.find(x => x.id === d.id) || bad("List not found"), t = clip(d.t, 300);
        if (blockedSet(db, m.id).has(l.by)) bad("Not allowed");
        if (!t) bad("Write a comment first");
        l.comments = l.comments || [];
        if (l.comments.length >= 200) bad("This list has too many comments");
        l.comments.push({ by: m.id, t, ts: Date.now() });
        break;
      }
      case "ldelcomment": {
        const m = me(), l = db.lists.find(x => x.id === d.id) || bad("List not found"), i = parseInt(d.i, 10);
        const c = (l.comments || [])[i];
        if (!c) bad("Comment not found");
        if (c.by !== m.id && l.by !== m.id && !isAdmin()) bad("Not allowed");
        l.comments.splice(i, 1);
        break;
      }

      case "forgot": {
        const who = clip(d.who, 120).toLowerCase().replace(/^@/, "");
        const u = who && db.users.find(x => x.handle === who || x.email === who);
        if (u && !db.suspended.includes(u.id)) {
          const t = randomBytes(32).toString("hex");
          Object.keys(db.resets).forEach(k => { if (db.resets[k].exp < Date.now()) delete db.resets[k]; });
          db.resets[sha(t)] = { uid: u.id, exp: Date.now() + 3600000 };
          await save(db, raw);
          try { await sendReset(u.email, origin + "/#reset=" + t); } catch (e) { console.error("Mail failed:", e.message); }
        }
        break;
      }
      case "resetpw": {
        const pw = String(d.pw || ""), r = db.resets[sha(d.token || "")];
        if (pw.length < 6 || pw.length > 100) bad("New password needs at least 6 characters");
        if (!r || r.exp < Date.now()) bad("This reset link has expired. Ask for a new one.");
        const u = U(db, r.uid);
        if (!u) bad("Account not found");
        u.pw = hashPw(pw);
        delete db.resets[sha(d.token)];
        dropSessions(db, u.id);
        uid = u.id; extra.token = newSession(db, u.id);
        break;
      }
      case "setemail": {
        const m = me(), email = clip(d.email, 120).toLowerCase();
        if (!checkPw(d.pw, m.pw)) bad("Wrong password");
        if (!emailOk(email)) bad("Enter a valid email");
        if (db.users.some(u => u.id !== m.id && u.email === email)) bad("That email already has an account");
        m.email = email;
        break;
      }
      case "changepw": {
        const m = me(), pw = String(d.pw || "");
        if (!checkPw(d.old, m.pw)) bad("Current password is wrong");
        if (pw.length < 6 || pw.length > 100) bad("New password needs at least 6 characters");
        m.pw = hashPw(pw);
        break;
      }
      case "deleteaccount": {
        const m = me();
        if (!checkPw(d.pw, m.pw)) bad("Wrong password");
        const id = m.id;
        /* remove Feature Picks photos of this member's posts and pieces */
        for (const x of [...db.posts.filter(p => p.by === id && p.img), ...db.features.filter(f => f.by === id && f.img)]) {
          try { await redis.del("tg:img:" + x.img); } catch (e) { console.error(e.message); }
        }
        if (m.idpic) { try { await redis.del("tg:img:" + m.idpic); } catch (e) { console.error(e.message); } }
        db.users = db.users.filter(u => u.id !== id);
        db.users.forEach(u => { u.following = u.following.filter(x => x !== id); u.blocked = u.blocked.filter(x => x !== id); u.notes = u.notes.filter(n => n.from !== id); });
        db.posts = db.posts.filter(p => p.by !== id);
        db.posts.forEach(p => {
          p.likedBy = p.likedBy.filter(x => x !== id);
          p.comments = p.comments.filter(c => c.by !== id);
          p.comments.forEach(c => { c.replies = (c.replies || []).filter(r => r.by !== id); c.likedBy = (c.likedBy || []).filter(x => x !== id); });
        });
        db.reposts = db.reposts.filter(r => r.by !== id && db.posts.some(p => p.id === r.pid));
        db.lists = db.lists.filter(l => l.by !== id);
        db.lists.forEach(l => { l.comments = (l.comments || []).filter(c => c.by !== id); });
        db.clubs.forEach(c => { c.members = c.members.filter(x => x !== id); });
        const gone = new Set(db.clubs.filter(c => c.by === id).map(c => c.id));
        db.clubs = db.clubs.filter(c => c.by !== id);
        db.cmsgs = db.cmsgs.filter(x => x.by !== id && !gone.has(x.club));
        db.features = db.features.filter(f => f.by !== id);
        delete db.core[id];
        delete db.crew[id];
        delete db.tstaff[id];
        db.pitches = db.pitches.filter(x => x.by !== id);
        db.subs = db.subs.filter(x => x.by !== id);
        [...db.tposts, ...db.flipbooks].forEach(x => ["by", "art", "layout", "cpub", "ops", "cover", "review"].forEach(f => { x[f] = (Array.isArray(x[f]) ? x[f] : []).filter(k => k !== id); }));
        db.tposts.forEach(x => {
          x.comments = (x.comments || []).filter(c => c.by !== id);
          x.comments.forEach(c => { c.replies = (c.replies || []).filter(r => r.by !== id); });
        });
        db.tposts.forEach(x => { x.likedBy = (x.likedBy || []).filter(k => k !== id); });
        db.flipbooks.forEach(x => {
          x.likedBy = (x.likedBy || []).filter(k => k !== id);
          x.comments = (x.comments || []).filter(c => c.by !== id);
          x.comments.forEach(c => { c.replies = (c.replies || []).filter(r => r.by !== id); });
        });
        db.admins = db.admins.filter(x => x !== id);
        db.mods = db.mods.filter(x => x !== id);
        db.polls.forEach(l => { delete l.votes[id]; });
        db.asks = db.asks.filter(x => x.h !== askHash(id));
        db.swaps = db.swaps.filter(x => x.by !== id);
        db.swaps.forEach(x => { x.recs = (x.recs || []).filter(k => k.by !== id); x.recs.forEach(k => { k.likedBy = (k.likedBy || []).filter(z => z !== id); }); });
        db.bingos.forEach(l => { delete l.marks[id]; });
        db.takes = db.takes.filter(x => x.by !== id);
        db.takes.forEach(x => { x.agree = (x.agree || []).filter(k => k !== id); x.disagree = (x.disagree || []).filter(k => k !== id); x.comments = (x.comments || []).filter(c => c.by !== id); });
        db.guesses = db.guesses.filter(x => x.by !== id);
        db.guesses.forEach(x => { x.solved = (x.solved || []).filter(k => k.by !== id); if (x.tries) delete x.tries[id]; });
        db.meets = db.meets.filter(x => x.by !== id);
        db.meets.forEach(x => { x.going = (x.going || []).filter(k => k !== id); x.comments = (x.comments || []).filter(c => c.by !== id); if (gone.has(x.club)) x.club = ""; });
        db.challenges.forEach(x => { if (x.prog) delete x.prog[id]; });
        evPurge(db, id);
        db.msgs = db.msgs.filter(x => x.from !== id && x.to !== id);
        db.reports = db.reports.filter(r => r.by !== id && (db.posts.some(p => p.id === r.pid) || db.tposts.some(p => p.id === r.pid) || db.flipbooks.some(p => p.id === r.pid) || db.takes.some(p => p.id === r.pid)));
        db.suspended = db.suspended.filter(x => x !== id);
        dropSessions(db, id);
        uid = null; extra.token = "";
        break;
      }

      /* ---- CHANGED: Fresh pick with draft / live / archived (lead admin only, like before) ---- */
      case "setpick": {
        if (!isOwner()) bad("Lead admin only");
        const type = clip(d.type, 20), media = clip(d.media, 80), note = clip(d.note, 200);
        if (!TYPES.includes(type) || !media) bad("Add a category and a title first");
        const k = d.id ? (db.picks.find(x => x.id === d.id) || bad("Pick not found")) : null;
        if (!k && db.picks.length >= 100) bad("Delete some old picks first");
        const draft = !!d.draft, wasDraft = !!k && stOf(k) === "draft";
        const next = !k ? (draft ? "draft" : "live") : wasDraft ? (draft ? "draft" : "live") : stOf(k);
        /* only one live pick: publishing a new one archives the old one */
        if (next === "live" && (!k || wasDraft)) db.picks.forEach(x => { if (x !== k && isLive(x)) x.status = "archived"; });
        if (k) { Object.assign(k, { type, media, note, status: next, edited: true }); if (wasDraft && next === "live") k.ts = Date.now(); }
        else db.picks.push({ id: id8(), type, media, note, status: next, ts: Date.now() });
        syncPick(db);
        break;
      }
      case "delpick": {
        if (!isOwner()) bad("Lead admin only");
        db.picks = db.picks.filter(x => x.id !== d.id);
        syncPick(db);
        break;
      }
      /* ---- CHANGED: move any activity between live, draft and archived ---- */
      case "setstatus": {
        const to = d.to === "draft" || d.to === "archived" ? d.to : "live";
        const list = { pick: db.picks, prompt: db.prompts, poll: db.polls, bingo: db.bingos, event: db.events, challenge: db.challenges }[d.k] || bad("Unknown activity");
        if (d.k === "pick" ? !isOwner() : !isAdmin()) bad(d.k === "pick" ? "Lead admin only" : "Admins only");
        const x = list.find(i => i.id === d.id) || bad("Not found");
        if (to === "live") {
          if (d.k === "poll" && !pollReady(x)) bad("Finish the options first. Edit the draft, then publish.");
          if (d.k === "bingo" && (x.cells || []).length !== 25) bad("A bingo card needs exactly 25 squares before it can go live");
          x.ts = Date.now();
          if (d.k === "pick") list.forEach(i => { if (i !== x && isLive(i)) i.status = "archived"; });
        }
        x.status = to;
        if (d.k === "pick") syncPick(db);
        break;
      }
      case "setabout": {
        if (!isOwner()) bad("Lead admin only");
        const head = clip(d.head, 200), body = clip(d.body, 3000), timesText = clip(d.timesText, 3000), email = clip(d.email, 120).toLowerCase();
        const crew = parseStaff(d.crew);
        const insta = clip(d.insta, 100).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[\/?].*$/, "");
        if (insta && !/^[A-Za-z0-9._]{1,30}$/.test(insta)) bad("Instagram name can only have letters, numbers, dots and underscores");
        if (email && !emailOk(email)) bad("Enter a valid contact email");
        db.about = head || body || timesText || insta || email || crew.length ? { head, body, crew, timesText, insta, email, ts: Date.now() } : null;
        break;
      }
      case "settimes": {
        if (!isOwner()) bad("Lead admin only");
        const head = clip(d.head, 200), body = clip(d.body, 3000), about = clip(d.about, 3000);
        const joinHead = clip(d.joinHead, 100), joinBody = clip(d.joinBody, 500), joinEmail = clip(d.joinEmail, 120).toLowerCase();
        const abHead = clip(d.abHead, 100), abBody = clip(d.abBody, 500);
        /* NEW: title and text of the Write with Us page (editable by the lead admin) */
        const writeHead = clip(d.writeHead, 100), writeBody = clip(d.writeBody, 500);
        const bnIn = d.bn && typeof d.bn === "object" ? d.bn : {}, bn = {};
        ["k1", "h1", "t1", "b1", "k2", "h2", "t2", "b2", "k3", "b3"].forEach(k => { bn[k] = clip(bnIn[k], k[0] === "t" ? 400 : 100); });
        let joinLink = clip(d.joinLink, 300);
        if (joinLink) {
          if (!/^https?:\/\//i.test(joinLink)) joinLink = "https://" + joinLink;
          try { if (!/^https?:$/.test(new URL(joinLink).protocol)) throw new Error("x"); } catch (e) { bad("The Google Form link is not valid"); }
        }
        if (joinEmail && !emailOk(joinEmail)) bad("Enter a valid email for the join box");
        const editorial = parseStaff(d.editorial), artpub = parseStaff(d.artpub);
        db.times = head || body || about || joinHead || joinBody || joinEmail || abHead || abBody || writeHead || writeBody || joinLink || Object.values(bn).some(Boolean) || editorial.length || artpub.length ? { head, body, about, joinHead, joinBody, joinEmail, joinLink, abHead, abBody, writeHead, writeBody, bn, editorial, artpub, ts: Date.now() } : null;
        break;
      }
      /* ---- Member ID card: lead admin turns it on, members pick their Top 4, avatar and QR ---- */
      case "setidon": {
        if (!isOwner()) bad("Lead admin only");
        db.idOn = !!d.on;
        break;
      }
      case "setidqr": {
        if (!isOwner()) bad("Lead admin only");
        if (d.rm) { if (db.idqr) await redis.del("tg:img:" + db.idqr); db.idqr = ""; }
        else db.idqr = await putImg(db.idqr, { data: d.data });
        break;
      }
      case "saveid": {
        const m = me();
        if (!db.idOn && !isOwner()) bad("Member ID cards are not open yet");
        if (d.top !== undefined) m.idtop = TOPK.includes(d.top) ? d.top : "";
        if (d.avatar !== undefined) { const av = clip(d.avatar, 8); if (av) m.avatar = av; }
        if (typeof d.pdata === "string" && d.pdata) m.idpic = await putImg(m.idpic || "", { data: d.pdata });
        else if (d.rmpic && m.idpic) { await redis.del("tg:img:" + m.idpic); m.idpic = ""; }
        break;
      }
      case "setcrew": {
        if (!isAdmin()) bad("Admins only");
        const t = U(db, d.id);
        if (!t) bad("Member not found");
        const team = CREW_TEAMS.includes(d.team) ? d.team : "";
        if (team) db.crew[t.id] = team; else delete db.crew[t.id];
        break;
      }

      /* ---- Flipbook page uploads (one 3:4 page per request) ---- */
      case "tpage": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Only publishers can post in the Times");
        const dd = String(d.data || "");
        const mm = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dd);
        if (!mm || dd.length > 700000) bad("That page could not be used. Try another one.");
        const nid = id8() + id8();
        await redis.set("tg:img:" + nid, mm[1]);
        await redis.set("tg:pend:" + nid, m.id, { ex: 86400 }); /* waiting for the piece to be saved, cleaned up by tpagedrop */
        extra.pid = nid;
        break;
      }
      case "tpagedrop": {
        const m = me();
        for (const x of (Array.isArray(d.ids) ? d.ids : []).slice(0, 30)) {
          const k = String(x).replace(/[^a-z0-9]/gi, "").slice(0, 20);
          if (k && (await redis.get("tg:pend:" + k)) === m.id) { await redis.del("tg:img:" + k); await redis.del("tg:pend:" + k); }
        }
        break;
      }

      /* ---- Flipbooks (their own section in the Times, separate from posts) ---- */
      case "fbsave": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Only publishers can post flipbooks");
        /* CHANGED: flipbook drafts. A draft needs a title and at least 1 page, and is only seen by publishers and admins. */
        const draft = !!d.draft;
        const title = clip(d.title, 140), sub = clip(d.sub, 160), desc = clip(d.desc, 1000), roll = parseStaff(d.roll);
        if (!title) bad("Add a title first");
        /* team-only visibility */
        const teamOnly = !!d.teamOnly;
        const credit = (v, role, what) => creditList(db, v, x => tRolesOf(db, x).includes(role), what + " must be someone on the Times team");
        const by = credit(d.by, "writer", "The writer"), art = credit(d.art, "artist", "The artist"), layout = credit(d.layout, "artist", "The layout artist");
        const crPub = v => creditList(db, v, x => tRolesOf(db, x).includes("publication") || tRolesOf(db, x).includes("publisher"), "The publisher must be someone on the Times team");
        const cpub = crPub(d.cpub), ops = credit(d.ops, "operations", "The operations person");
        const zx = zineExtra(db, d, true);
        const old = d.id ? (db.flipbooks.find(x => x.id === d.id) || bad("Flipbook not found")) : null;
        if (!old && db.flipbooks.length >= 100) bad("Delete some old flipbooks first");
        let pages = old ? old.pages : [];
        const want = (Array.isArray(d.pages) ? d.pages : []).map(x => String(x).replace(/[^a-z0-9]/gi, "").slice(0, 20));
        if (want.length < (draft ? 1 : 2) || want.length > 30) bad(draft ? "A draft needs 1 to 30 pages" : "A flipbook needs 2 to 30 pages");
        if (new Set(want).size !== want.length) bad("The same page is in the flipbook twice");
        for (const pid of want) {
          if (pages.includes(pid)) continue;
          if ((await redis.get("tg:pend:" + pid)) !== m.id) bad("A page upload expired. Add the pages again.");
        }
        for (const pid of want) if (!pages.includes(pid)) await redis.del("tg:pend:" + pid);
        for (const pid of pages) if (!want.includes(pid)) await redis.del("tg:img:" + pid);
        pages = want;
        if (old) {
          Object.assign(old, { title, sub, desc, roll, by, art, layout, cpub, ops, pages, teamOnly, ...zx });
          /* a draft stays a draft unless it is published now; a published flipbook is marked edited */
          if (old.draft) {
            delete old.publishAt; /* clears any old schedule */
            if (!draft) { delete old.draft; old.ts = Date.now(); }
          }
          else old.edited = true;
          extra.fid = old.id;
        }
        else { const nf = { id: id8(), title, sub, desc, roll, by, art, layout, cpub, ops, pages, teamOnly, ...zx, ts: Date.now(), pub: m.id, ...(draft ? { draft: true } : {}) }; db.flipbooks.push(nf); extra.fid = nf.id; }
        break;
      }
      /* CHANGED: publish a saved flipbook draft from its preview */
      case "fbpublish": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        const f = db.flipbooks.find(x => x.id === d.id) || bad("Flipbook not found");
        if ((f.pages || []).length < 2) bad("A flipbook needs at least 2 pages before it can be published");
        delete f.draft; delete f.publishAt; f.ts = Date.now();
        extra.fid = f.id;
        break;
      }
      case "fbdel": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        const f = db.flipbooks.find(x => x.id === d.id) || bad("Flipbook not found");
        for (const pg of f.pages) { try { await redis.del("tg:img:" + pg); } catch (e) { console.error(e.message); } }
        db.flipbooks = db.flipbooks.filter(x => x !== f);
        db.reports = db.reports.filter(r => r.pid !== f.id);
        break;
      }

      case "tpost": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Only publishers can post in the Times");
        /* CHANGED: drafts. A draft only needs a headline and is only seen by publishers and admins. */
        const draft = !!d.draft;
        const sec = TSEC.includes(d.sec) ? d.sec : bad("Pick a section");
        const title = clip(d.title, 140), text = clip(d.text, 20000), refs = clip(d.refs, 3000);
        const kind = TKINDS.includes(d.kind) ? d.kind : bad("Pick a type: Article, Analysis, Explainer, Listicle, Review, Essay or Recommendation");
        if (!title) bad("Add a headline first");
        if (!text && !draft) bad("Add the content first");
        /* team-only visibility */
        const teamOnly = !!d.teamOnly;
        const credit = (v, role, what) => creditList(db, v, x => tRolesOf(db, x).includes(role), what + " must be someone on the Times team");
        const by = credit(d.by, "writer", "The writer"), art = credit(d.art, "artist", "The artist"), layout = credit(d.layout, "artist", "The layout artist");
        const crPub = v => creditList(db, v, x => tRolesOf(db, x).includes("publication") || tRolesOf(db, x).includes("publisher"), "The publisher must be someone on the Times team");
        /* CHANGED: Issue, Cover by, Review by, Published by and Operations by are now saved for every section, not only the Zine. */
        const cpub = crPub(d.cpub), ops = credit(d.ops, "operations", "The operations person");
        const zx = zineExtra(db, d, true);
        const old = d.id ? (db.tposts.find(x => x.id === d.id) || bad("Piece not found")) : null;
        let img = old ? old.img || "" : "";
        if (typeof d.data === "string" && d.data) {
          const mm = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(d.data);
          if (!mm || d.data.length > 700000) bad("That photo could not be used. Try another one.");
          const nid = id8() + id8();
          await redis.set("tg:img:" + nid, mm[1]);
          if (img) await redis.del("tg:img:" + img);
          img = nid;
        } else if (!d.keepImg && img) {
          await redis.del("tg:img:" + img);
          img = "";
        }
        if (old) {
          Object.assign(old, { sec, kind, title, text, refs, by, art, layout, cpub, ops, img, teamOnly, ...zx });
          /* a draft stays a draft unless it is published now; a published piece is marked edited */
          if (old.draft) {
            delete old.publishAt; /* clears any old schedule */
            if (!draft) { delete old.draft; old.ts = Date.now(); }
          }
          else old.edited = true;
          extra.tid = old.id;
        }
        else {
          const np = { id: id8(), sec, kind, title, text, refs, by, art, layout, cpub, ops, img, teamOnly, ...zx, comments: [], ts: Date.now(), pub: m.id, ...(draft ? { draft: true } : {}) };
          db.tposts.push(np); extra.tid = np.id;
        }
        break;
      }
      /* CHANGED: publish a saved draft straight from the list */
      case "tpublish": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        const tp = db.tposts.find(x => x.id === d.id) || bad("Piece not found");
        if (!tp.text) bad("Add the content first");
        delete tp.draft; delete tp.publishAt; tp.ts = Date.now();
        extra.tid = tp.id;
        break;
      }

      /* ---- Zine issues (only Editorial can write an issue) ---- */
      case "saveissue": {
        const m = me();
        if (!isEditorial(db, m.id)) bad("Only the Editorial team can write an issue");
        const name = clip(d.name, 60);
        if (!name) bad("Give the issue a name, like Issue 1: Tangerine");
        if (d.id) { const k = db.issues.find(x => x.id === d.id) || bad("Issue not found"); k.name = name; }
        else {
          if (db.issues.length >= 100) bad("Delete some old issues first");
          db.issues.push({ id: id8(), name, by: m.id, ts: Date.now() });
        }
        break;
      }
      case "delissue": {
        const m = me();
        if (!isEditorial(db, m.id)) bad("Only the Editorial team can delete an issue");
        db.issues = db.issues.filter(x => x.id !== d.id);
        [...db.tposts, ...db.flipbooks].forEach(x => { if (x.issue === d.id) x.issue = ""; });
        break;
      }

      /* ---- Tangerines (likes) on Times pieces and flipbooks ---- */
      case "tlike": {
        const m = me(), tp = TP(db, d.id);
        const i = tp.likedBy.indexOf(m.id);
        if (i >= 0) tp.likedBy.splice(i, 1); else tp.likedBy.push(m.id);
        break;
      }

      /* ---- Comments on Times pieces and flipbooks ---- */
      case "tcomment": {
        const m = me(), tp = TP(db, d.id), t = clip(d.t, 300);
        if (!t) bad("Write a comment first");
        tp.comments = tp.comments || [];
        if (tp.comments.length >= 300) bad("This piece has too many comments");
        tp.comments.push({ by: m.id, t, ts: Date.now(), replies: [] });
        break;
      }
      case "teditcomment": {
        const m = me(), tp = TP(db, d.id), c = (tp.comments || [])[parseInt(d.i, 10)], t = clip(d.t, 300);
        if (!c || c.by !== m.id) bad("You can only edit your own comments");
        if (!t) bad("Comment cannot be empty");
        c.t = t; c.edited = true;
        break;
      }
      case "tdelcomment": {
        const m = me(), tp = TP(db, d.id), i = parseInt(d.i, 10), c = (tp.comments || [])[i];
        if (!c) bad("Comment not found");
        if (c.by !== m.id && !isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        tp.comments.splice(i, 1);
        db.reports = db.reports.filter(r => !(r.tt && r.pid === tp.id));
        break;
      }
      case "treply": {
        const m = me(), tp = TP(db, d.id), c = (tp.comments || [])[parseInt(d.i, 10)], t = clip(d.t, 300);
        if (!c) bad("Comment not found");
        if (!t) bad("Write a reply first");
        c.replies = c.replies || [];
        if (c.replies.length >= 100) bad("Too many replies");
        c.replies.push({ by: m.id, t, ts: Date.now() });
        break;
      }
      case "tdelreply": {
        const m = me(), tp = TP(db, d.id), c = (tp.comments || [])[parseInt(d.i, 10)], r = c && (c.replies || [])[parseInt(d.j, 10)];
        if (!r) bad("Reply not found");
        if (r.by !== m.id && !isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        c.replies.splice(parseInt(d.j, 10), 1);
        break;
      }
      case "treport": {
        const m = me(), tp = TP(db, d.id), i = parseInt(d.i, 10);
        if (!(tp.comments || [])[i]) bad("Comment not found");
        /* CHANGED: uses the new report reasons (Spoiler, Plagiarism, Bullying or harassment, Others) */
        const reason = REPORT_REASONS.includes(d.reason) ? d.reason : bad("Pick a reason");
        if (db.reports.some(r => r.by === m.id && r.pid === tp.id && r.i === i && r.tt)) break;
        db.reports.push({ id: id8(), kind: "comment", tt: true, by: m.id, pid: tp.id, i, reason, detail: reason === "Others" ? clip(d.detail, 200) : "", ts: Date.now() });
        if (db.reports.length > 200) db.reports.shift();
        break;
      }

      case "tdel": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        const tp = db.tposts.find(x => x.id === d.id) || bad("Piece not found");
        if (tp.img) { try { await redis.del("tg:img:" + tp.img); } catch (e) { console.error(e.message); } }
        db.tposts = db.tposts.filter(x => x !== tp);
        db.reports = db.reports.filter(r => r.pid !== tp.id);
        break;
      }
      case "tfeature": {
        const m = me();
        if (!isAdmin() && !tRolesOf(db, m.id).includes("publisher")) bad("Not allowed");
        const tp = db.tposts.find(x => x.id === d.id) || bad("Piece not found");
        if (tp.draft) bad("Publish it first");
        if (d.on) {
          if (!tp.feat && db.tposts.filter(x => x.feat).length >= 6) bad("You can feature up to 6 pieces. Remove one first.");
          tp.feat = Date.now();
        } else tp.feat = 0;
        break;
      }
      case "settstaff": {
        if (!isOwner()) bad("Lead admin only");
        const t = U(db, d.id);
        if (!t) bad("Member not found");
        if (!TROLES.includes(d.role)) bad("Unknown role");
        const cur = tRolesOf(db, t.id).filter(r => r !== d.role);
        if (d.on) cur.push(d.role);
        if (cur.length) db.tstaff[t.id] = TROLES.filter(r => cur.includes(r)); else delete db.tstaff[t.id];
        break;
      }

      /* ---- Pitch box (Times) ---- */
      case "pitch": {
        /* Pitching does not need an account. Logged-in non-team members and visitors can pitch while the box is open. */
        const m = uid ? U(db, uid) : null;
        if (m ? !canPitch(db, m.id) : !db.pitchOpen) bad("Pitching is closed right now, or reserved for non-team members");
        if (d.id && !m) bad("Log in to edit a pitch");
        const gName = m ? "" : clip(d.name, 60), gEmail = m ? "" : clip(d.email, 120).toLowerCase();
        if (!m && !gName) bad("Add your name so the team knows who sent it");
        if (gEmail && !emailOk(gEmail)) bad("That email does not look right. Leave it empty if you prefer.");
        const sec = TSEC.includes(d.sec) ? d.sec : bad("Pick a section");
        const kind = TKINDS.includes(d.kind) ? d.kind : bad("Pick a type");
        const title = clip(d.title, 140), text = clip(d.text, 3000);
        if (!title) bad("Add a headline first");
        if (!text) bad("Write your pitch first");
        const reviewer = !!m && canReviewPitch(db, m.id);
        if (d.id) {
          const p = db.pitches.find(x => x.id === d.id) || bad("Pitch not found");
          if (p.by !== m.id && !reviewer) bad("You can only edit your own pitches");
          Object.assign(p, { sec, kind, title, text, edited: true });
          if (p.by === m.id && p.status === "returned") { p.status = "pending"; p.note = ""; } /* writer fixed it and sends it again */
        } else {
          if (db.pitches.length >= 300) bad("The pitch box is full. Ask a publisher to clear old ones.");
          if (m && db.pitches.filter(x => x.by === m.id).length >= 20) bad("You have 20 pitches waiting. Wait for a reply first.");
          if (!m && db.pitches.filter(x => !x.by).length >= 100) bad("The pitch box is full for visitors right now. Please try again later.");
          if (db.pitches.some(x => x.title === title && x.text === text)) bad("This pitch was already sent");
          db.pitches.push({ id: id8(), by: m ? m.id : "", ...(m ? {} : { name: gName, email: gEmail }), sec, kind, title, text, status: "pending", note: "", ts: Date.now() });
          const who = m ? `${m.name} (@${m.handle})` : `${gName} (visitor)`, whoH = m ? `<b>${esc(m.name)}</b> (@${esc(m.handle)})` : `<b>${esc(gName)}</b> (visitor)`;
          db.users.filter(u => canReviewPitch(db, u.id) && (!m || u.id !== m.id) && u.email).forEach(rv => mails.push(() => sendMail(rv.email, "Times: new pitch",
            `${who} sent a pitch: "${title}".\n\nOpen the Tangerine Times and tap Pitch box.`,
            `<p>${whoH} sent a pitch: <b>${esc(title)}</b>.</p><p>Open the Tangerine Times and tap Pitch box.</p>`)));
        }
        break;
      }
      case "pitchback": {
        const m = me();
        if (!canReviewPitch(db, m.id)) bad("Only publishers and editors can send a pitch back");
        const p = db.pitches.find(x => x.id === d.id) || bad("Pitch not found");
        p.status = "returned"; p.note = clip(d.note, 500);
        const au = U(db, p.by) || (p.email ? { email: p.email } : null);
        if (au && au.email) mails.push(() => sendMail(au.email, "Your Times pitch was sent back",
          `"${p.title}" was sent back to you.${p.note ? "\n\nNote: " + p.note : ""}\n\nOpen the Tangerine Times, tap Pitch box, edit it and send it again.`,
          "<p>" + esc(`"${p.title}" was sent back to you.` + (p.note ? "\n\nNote: " + p.note : "")).replace(/\n/g, "<br>") + "</p>"));
        break;
      }
      /* NEW: reviewers can mark a pitch Waiting (pending), In review, Accepted or Declined. The writer gets an email for Accepted and Declined. */
      case "pitchstatus": {
        const m = me();
        if (!canReviewPitch(db, m.id)) bad("Only publishers and editors can change a pitch status");
        const p = db.pitches.find(x => x.id === d.id) || bad("Pitch not found");
        const st = PITCH_STATUS.includes(d.status) ? d.status : bad("Unknown status");
        p.status = st; p.note = clip(d.note, 500);
        if (st === "accepted" || st === "declined") {
          const au = U(db, p.by) || (p.email ? { email: p.email } : null);
          const ok = st === "accepted";
          const msg = ok
            ? `Good news! Your Times pitch "${p.title}" was accepted.${p.note ? "\n\nNote: " + p.note : ""}\n\nThe team will be in touch about the next steps.`
            : `Thank you for sending "${p.title}". The team is not able to take this pitch forward right now.${p.note ? "\n\nNote: " + p.note : ""}\n\nYou are always welcome to pitch again.`;
          if (au && au.email) mails.push(() => sendMail(au.email, ok ? "Your Times pitch was accepted" : "An update on your Times pitch", msg, "<p>" + esc(msg).replace(/\n/g, "<br>") + "</p>"));
        }
        break;
      }
      case "pitchdel": {
        const m = me(), p = db.pitches.find(x => x.id === d.id) || bad("Pitch not found");
        if ((!p.by || p.by !== m.id) && !canReviewPitch(db, m.id)) bad("Not allowed");
        db.pitches = db.pitches.filter(x => x !== p);
        break;
      }

      /* ---- Submission box (Times): finished pieces from non-team members, no cover photo. On/off by the lead admin. ---- */
      case "submission": {
        const m = me();
        if (!canSubmit(db, m.id)) bad("Submissions are closed right now, or reserved for non-team members");
        const sec = TSEC.includes(d.sec) ? d.sec : bad("Pick a section");
        const kind = TKINDS.includes(d.kind) ? d.kind : bad("Pick a type");
        const title = clip(d.title, 140), text = clip(d.text, 20000), refs = clip(d.refs, 3000);
        if (!title) bad("Add a headline first");
        if (!text) bad("Write your piece first");
        const reviewer = canReviewSub(db, m.id);
        if (d.id) {
          const p = db.subs.find(x => x.id === d.id) || bad("Submission not found");
          if (p.by !== m.id && !reviewer) bad("You can only edit your own submissions");
          Object.assign(p, { sec, kind, title, text, refs, edited: true });
          if (p.by === m.id && p.status === "returned") { p.status = "pending"; p.note = ""; }
        } else {
          if (db.subs.length >= 300) bad("The submission box is full. Ask a publisher to clear old ones.");
          if (db.subs.filter(x => x.by === m.id).length >= 20) bad("You have 20 submissions waiting. Wait for a reply first.");
          db.subs.push({ id: id8(), by: m.id, sec, kind, title, text, refs, status: "pending", note: "", ts: Date.now() });
          db.users.filter(u => canReviewSub(db, u.id) && u.id !== m.id && u.email).forEach(rv => mails.push(() => sendMail(rv.email, "Times: new submission",
            `${m.name} (@${m.handle}) sent a submission: "${title}".\n\nOpen the Tangerine Times and tap Submissions.`,
            `<p><b>${esc(m.name)}</b> (@${esc(m.handle)}) sent a submission: <b>${esc(title)}</b>.</p><p>Open the Tangerine Times and tap Submissions.</p>`)));
        }
        break;
      }
      case "subback": {
        const m = me();
        if (!canReviewSub(db, m.id)) bad("Only publishers and editors can send a submission back");
        const p = db.subs.find(x => x.id === d.id) || bad("Submission not found");
        p.status = "returned"; p.note = clip(d.note, 500);
        const au = U(db, p.by);
        if (au && au.email) mails.push(() => sendMail(au.email, "Your Times submission was sent back",
          `"${p.title}" was sent back to you.${p.note ? "\n\nNote: " + p.note : ""}\n\nOpen the Tangerine Times, tap My submissions, edit it and send it again.`,
          "<p>" + esc(`"${p.title}" was sent back to you.` + (p.note ? "\n\nNote: " + p.note : "")).replace(/\n/g, "<br>") + "</p>"));
        break;
      }
      case "subdel": {
        const m = me(), p = db.subs.find(x => x.id === d.id) || bad("Submission not found");
        if (p.by !== m.id && !canReviewSub(db, m.id)) bad("Not allowed");
        db.subs = db.subs.filter(x => x !== p);
        break;
      }

      case "setjoinoff": {
        if (!isOwner()) bad("Lead admin only");
        /* CHANGED: "team" added (turns The Team section on the Times pages off and on) */
        /* CHANGED: "swaps" added (turns Swaps on Home off and on) */
        /* CHANGED: "write" added (turns the Write with Us tab in the Times off and on) */
        if (d.where !== "home" && d.where !== "times" && d.where !== "team" && d.where !== "swaps" && d.where !== "write") bad("Unknown place");
        db.joinOff[d.where] = !!d.off;
        break;
      }
      case "setsubopen": {
        if (!canReviewPitch(db, uid)) bad("Only publishers, editors and admins can do this");
        db.subOpen = !!d.on;
        break;
      }
      case "setpitchopen": {
        if (!canReviewPitch(db, uid)) bad("Only publishers, editors and admins can do this");
        db.pitchOpen = !!d.on;
        break;
      }

      /* ---- Feature Picks: editors invite a member's post, the author accepts ---- */
      case "featinvite": {
        const m = me();
        if (!isEditor()) bad("Editors only");
        const p = P(d.id);
        if (p.draft) bad("Drafts cannot be featured");
        if (p.featured) bad("This post is already in Feature Picks");
        if (p.by === m.id) { p.featured = true; p.featuredAt = Date.now(); delete p.fInvite; break; }
        if (p.fInvite) bad("You already invited this author");
        p.fInvite = { by: m.id, ts: Date.now() };
        note(db, p.by, "featinvite", m.id, p.id);
        /* Also send them a message so they know who invited them */
        if (!blockedSet(db, m.id).has(p.by)) db.msgs.push({ id: id8(), from: m.id, to: p.by, t: clip(`🍊 Hi! I invited your post "${p.title}" to Feature Picks. Open your notifications to accept or decline. If you accept, I can send you notes or edit it before it goes in.`, 1000), ts: Date.now(), read: false });
        const au = U(db, p.by);
        /* Email goes out only for: invitation, acceptance, rejection. Everything after that happens on the site. */
        if (au && au.email) mails.push(() => sendMail(au.email, "You are invited to Feature Picks",
          `${m.name} (@${m.handle}) invited your post "${p.title}" to Feature Picks.\n\nOpen Tangerine Takes and check your notifications to accept or decline:\n${origin}`,
          `<p><b>${esc(m.name)}</b> (@${esc(m.handle)}) invited your post <b>${esc(p.title)}</b> to Feature Picks.</p><p>Open <a href="${origin}">Tangerine Takes</a> and check your notifications to accept or decline.</p>`));
        break;
      }
      case "featreply": {
        const m = me(), p = P(d.id);
        if (p.by !== m.id) bad("Only the author can answer this");
        if (!p.fInvite) bad("There is no invite for this post");
        const inv = p.fInvite, ed = U(db, inv.by), yes = !!d.ok;
        if (yes) { inv.accepted = true; note(db, inv.by, "featyes", m.id, p.id); } /* not featured yet: the editor sends notes / edits first, then adds it */
        else { note(db, inv.by, "featno", m.id, p.id); delete p.fInvite; }
        if (ed && ed.email) {
          const subj = yes ? "Feature Picks invite accepted" : "Feature Picks invite declined";
          const msg = `${m.name} (@${m.handle}) ${yes ? "accepted" : "declined"} your Feature Picks invite for "${p.title}".` + (yes ? `\n\nYou can now send notes or edit the post on the site, then add it to Feature Picks:\n${origin}` : "");
          mails.push(() => sendMail(ed.email, subj, msg, "<p>" + esc(msg).replace(/\n/g, "<br>") + "</p>"));
        }
        break;
      }
      case "featpublish": {
        if (!isEditor()) bad("Editors only");
        const p = P(d.id);
        if (!(p.fInvite && p.fInvite.accepted)) bad("The author has not accepted yet");
        p.featured = true; p.featuredAt = Date.now(); delete p.fInvite;
        break;
      }
      case "featunpost": {
        if (!isEditor()) bad("Editors only");
        const p = P(d.id);
        delete p.featured; delete p.featuredAt; delete p.fInvite;
        break;
      }

      /* ---- BACKUP (lead admin only): the site downloads the data one piece at a time, then the photos 3 at a time ---- */
      case "backup": {
        if (!isOwner()) bad("Lead admin only");
        if (d.piece) {
          const k = PIECES.includes(d.piece) ? d.piece : bad("Unknown piece");
          /* login sessions, reset links and failed-login counters are left out on purpose */
          extra.piece = k === "meta"
            ? Object.fromEntries(META.filter(m => !["sessions", "resets", "fails"].includes(m)).map(m => [m, db[m]]))
            : db[k];
        } else { extra.pieces = PIECES; extra.imgIds = imgIdsOf(db); }
        break;
      }
      case "backupimg": {
        if (!isOwner()) bad("Lead admin only");
        const ids = (Array.isArray(d.ids) ? d.ids : []).slice(0, 3).map(x => String(x).replace(/[^a-z0-9]/gi, "").slice(0, 20)).filter(Boolean);
        const vals = ids.length ? await redis.mget(...ids.map(k => "tg:img:" + k)) : [];
        extra.imgs = {};
        ids.forEach((k, i) => { if (typeof vals[i] === "string") extra.imgs[k] = vals[i]; });
        break;
      }

      /* ---- Terms / Privacy / Rules / Welcome guide text, edited by the lead admin (empty text = back to the original) ---- */
      case "setlegal": {
        if (!isOwner()) bad("Lead admin only");
        const k = ["terms", "privacy", "rules", "guide"].includes(d.k) ? d.k : bad("Unknown page");
        const text = String(d.text == null ? "" : d.text).replace(/\r/g, "").trim().slice(0, 12000);
        if (text) db.legal[k] = { text, ts: Date.now() }; else delete db.legal[k];
        break;
      }

      /* ---- Ask the Team: anonymous questions, answered by the team (admins, Times publishers, Editorial editors) ---- */
      case "ask": {
        const m = me(), q = clip(d.q, 300);
        if (!db.askOpen) bad("The question box is closed right now");
        if (!q) bad("Write your question first");
        const h = askHash(m.id);
        if (db.asks.filter(x => x.h === h && !x.a).length >= 3) bad("You have 3 questions waiting. Wait for an answer first.");
        if (db.asks.length >= 300) bad("The question box is full. Please try again later.");
        db.asks.push({ id: id8(), h, q, ts: Date.now(), a: "", at: 0, ab: "" });
        break;
      }
      case "askanswer": {
        const m = me();
        if (!canReviewPitch(db, m.id)) bad("Only the team can answer");
        const x = db.asks.find(k => k.id === d.id) || bad("Question not found");
        const a2 = clip(d.a, 1500);
        if (!a2) bad("Write an answer first");
        x.a = a2; x.at = Date.now(); x.ab = m.id;
        break;
      }
      case "askdel": {
        const m = me(), x = db.asks.find(k => k.id === d.id) || bad("Question not found");
        if (!canReviewPitch(db, m.id) && !(x.h === askHash(m.id) && !x.a)) bad("Not allowed");
        db.asks = db.asks.filter(k => k !== x);
        break;
      }
      case "setseason": {
        if (!isOwner()) bad("Lead admin only");
        db.seasonOff = !!d.off;
        break;
      }
      case "setaskopen": {
        if (!isOwner()) bad("Lead admin only");
        db.askOpen = !!d.on;
        break;
      }

      /* ---- Recommendation swaps: "tell me something like X" ---- */
      case "swapnew": {
        const m = me(), type = TYPES.includes(clip(d.type, 20)) ? clip(d.type, 20) : bad("Pick a category");
        /* CHANGED: no new requests while the lead admin has Swaps turned off */
        if (db.joinOff.swaps) bad("Swaps is closed right now");
        const like = clip(d.like, 80), nt = clip(d.note, 300);
        if (!like) bad("Tell us what you liked first");
        if (db.swaps.filter(x => x.by === m.id && !x.closed).length >= 5) bad("You have 5 open requests. Mark one as found first.");
        if (db.swaps.length >= 200) bad("There are too many requests right now");
        db.swaps.push({ id: id8(), by: m.id, type, like, note: nt, ts: Date.now(), closed: false, recs: [] });
        break;
      }
      case "swaprec": {
        const m = me(), s2 = db.swaps.find(x => x.id === d.id) || bad("Request not found");
        const t2 = clip(d.t, 80), why = clip(d.why, 200);
        if (!t2) bad("Add the title you recommend");
        if (db.joinOff.swaps) bad("Swaps is closed right now");
        if (s2.closed) bad("This request is closed");
        if (blockedSet(db, m.id).has(s2.by)) bad("Not allowed");
        s2.recs = s2.recs || [];
        if (s2.recs.length >= 30) bad("This request has enough recommendations");
        if (s2.recs.filter(r => r.by === m.id).length >= 3) bad("You can add up to 3 recommendations per request");
        s2.recs.push({ id: id8(), by: m.id, t: t2, why, ts: Date.now(), likedBy: [] });
        break;
      }
      case "swaplike": {
        const m = me(), s2 = db.swaps.find(x => x.id === d.id) || bad("Request not found");
        const r2 = (s2.recs || []).find(x => x.id === d.r) || bad("Recommendation not found");
        if (blockedSet(db, m.id).has(r2.by)) bad("Not allowed");
        r2.likedBy = r2.likedBy || [];
        const k = r2.likedBy.indexOf(m.id);
        if (k >= 0) r2.likedBy.splice(k, 1); else r2.likedBy.push(m.id);
        break;
      }
      case "swapclose": {
        const m = me(), s2 = db.swaps.find(x => x.id === d.id) || bad("Request not found");
        if (s2.by !== m.id) bad("Only the person who asked can do this");
        s2.closed = !s2.closed;
        break;
      }
      case "swapdelrec": {
        const m = me(), s2 = db.swaps.find(x => x.id === d.id) || bad("Request not found");
        const r2 = (s2.recs || []).find(x => x.id === d.r) || bad("Recommendation not found");
        if (r2.by !== m.id && s2.by !== m.id && !isAdmin()) bad("Not allowed");
        s2.recs = s2.recs.filter(x => x !== r2);
        break;
      }
      case "swapdel": {
        const m = me(), s2 = db.swaps.find(x => x.id === d.id) || bad("Request not found");
        if (s2.by !== m.id && !isAdmin()) bad("Not allowed");
        db.swaps = db.swaps.filter(x => x !== s2);
        break;
      }

      /* ---- Hot takes (kind "hot") and Fresh takes = unpopular opinions (kind "fresh"): members tap Agree or Disagree ---- */
      case "takenew": {
        const m = me(), t = clip(d.t, 200), type = TYPES.includes(clip(d.type, 20)) ? clip(d.type, 20) : "Other";
        const kind = d.kind === "fresh" ? "fresh" : "hot";
        if (!t) bad(kind === "fresh" ? "Write your fresh take first" : "Write your hot take first");
        if (db.takes.filter(x => x.by === m.id && (x.kind === "fresh" ? "fresh" : "hot") === kind).length >= 10) bad("You have 10 up. Delete an old one first.");
        if (db.takes.length >= 600) bad("There are too many takes right now");
        db.takes.push({ id: id8(), by: m.id, t, type, kind, ts: Date.now(), agree: [], disagree: [], comments: [] });
        break;
      }
      case "takevote": {
        const m = me(), x = db.takes.find(k => k.id === d.id) || bad("Take not found");
        if (x.by === m.id) bad("You cannot vote on your own take");
        if (blockedSet(db, m.id).has(x.by)) bad("Not allowed");
        const v = d.v === "d" ? "d" : "a";
        x.agree = x.agree || []; x.disagree = x.disagree || [];
        const had = v === "a" ? x.agree.includes(m.id) : x.disagree.includes(m.id);
        x.agree = x.agree.filter(k => k !== m.id); x.disagree = x.disagree.filter(k => k !== m.id);
        if (!had) (v === "a" ? x.agree : x.disagree).push(m.id);
        break;
      }
      case "takedel": {
        const m = me(), x = db.takes.find(k => k.id === d.id) || bad("Take not found");
        if (x.by !== m.id && !isAdmin()) bad("Not allowed");
        db.takes = db.takes.filter(k => k !== x);
        /* reports about this take and its comments are no longer needed */
        db.reports = db.reports.filter(r => !(r.tk && r.pid === x.id));
        break;
      }
      /* ---- Comments on Hot takes and Fresh takes ---- */
      case "takecomment": {
        const m = me(), x = db.takes.find(k => k.id === d.id) || bad("Take not found"), t = clip(d.t, 300);
        if (!t) bad("Write a comment first");
        if (blockedSet(db, m.id).has(x.by)) bad("Not allowed");
        x.comments = x.comments || [];
        if (x.comments.length >= 100) bad("This take has too many comments");
        x.comments.push({ id: id8(), by: m.id, t, ts: Date.now(), ...(d.spoiler ? { spoiler: true } : {}) });
        break;
      }
      case "takedelcomment": {
        const m = me(), x = db.takes.find(k => k.id === d.id) || bad("Take not found");
        const c = (x.comments || []).find(k => k.id === d.c) || bad("Comment not found");
        if (c.by !== m.id && x.by !== m.id && !isAdmin()) bad("Not allowed");
        x.comments = x.comments.filter(k => k !== c);
        db.reports = db.reports.filter(r => !(r.tk && r.pid === x.id && r.cid === c.id));
        break;
      }
      /* Report a take (no d.c) or a comment on a take (d.c = the comment id). Admins see it in the Reports list. */
      case "takereport": {
        const m = me(), x = db.takes.find(k => k.id === d.id) || bad("Take not found");
        const cid = d.c ? clip(d.c, 20) : "";
        const c = cid ? ((x.comments || []).find(k => k.id === cid) || bad("Comment not found")) : null;
        const reason = REPORT_REASONS.includes(d.reason) ? d.reason : bad("Pick a reason");
        const target = c || x;
        if (target.by === m.id) bad("You cannot report your own " + (c ? "comment" : "take"));
        const detail = reason === "Others" ? clip(d.detail, 200) : "";
        if (reason === "Others" && !detail) bad("Tell us a little about what happened");
        if (db.reports.some(r => r.tk && r.by === m.id && r.pid === x.id && (r.cid || "") === cid)) break;
        db.reports.push({ id: id8(), kind: c ? "comment" : "post", tk: true, by: m.id, pid: x.id, cid, reason, detail, ts: Date.now() });
        if (db.reports.length > 200) db.reports.shift();
        break;
      }

      /* ---- Guess the title (Home activity): create or edit, with draft / live / archived like Bingo and This or that.
         The writer or an admin can edit it. A draft may be incomplete (needs a clue only). ---- */
      case "guesssave": {
        const m = me(), clue = clip(d.clue, 200), answer = clip(d.answer, 80), hint = clip(d.hint, 100);
        const type = TYPES.includes(clip(d.type, 20)) ? clip(d.type, 20) : "Other";
        if (!clue) bad("Write a clue first");
        const old = d.id ? (db.guesses.find(k => k.id === d.id) || bad("Puzzle not found")) : null;
        if (old && old.by !== m.id && !isAdmin()) bad("You can only edit your own puzzles");
        const wasDraft = !!old && stOf(old) === "draft";
        const draft = (!old || wasDraft) && !!d.draft;
        if (!draft && !normGuess(answer)) bad("Add the answer");
        if (old) {
          /* a new answer means old tries and wins no longer count */
          if (normGuess(answer) !== normGuess(old.answer)) { old.tries = {}; old.solved = []; }
          Object.assign(old, { clue, hint, type, answer, edited: true });
          if (wasDraft && !draft) { old.status = "live"; old.ts = Date.now(); }
          break;
        }
        if (db.guesses.filter(x => x.by === m.id && !x.closed && stOf(x) !== "archived").length >= 10) bad("You have 10 open puzzles. Close or archive one first.");
        if (db.guesses.length >= 400) bad("There are too many puzzles right now");
        db.guesses.push({ id: id8(), by: m.id, clue, hint, type, answer, ts: Date.now(), closed: false, tries: {}, solved: [], status: draft ? "draft" : "live" });
        break;
      }
      case "guessstatus": {
        const m = me(), g = db.guesses.find(k => k.id === d.id) || bad("Puzzle not found");
        if (g.by !== m.id && !isAdmin()) bad("Not allowed");
        const to = d.to === "draft" || d.to === "archived" ? d.to : "live";
        if (to === "live") {
          if (!normGuess(g.answer)) bad("Add the answer first. Edit the draft, then publish.");
          g.ts = Date.now();
        }
        g.status = to;
        break;
      }
      case "guessgo": {
        const m = me(), g = db.guesses.find(k => k.id === d.id) || bad("Puzzle not found");
        const t = clip(d.t, 80);
        if (!t) bad("Type your guess first");
        if (!isLive(g)) bad("This puzzle is not open");
        if (g.closed) bad("This puzzle is closed");
        if (g.by === m.id) bad("You wrote this one");
        if (blockedSet(db, m.id).has(g.by)) bad("Not allowed");
        g.tries = g.tries || {}; g.solved = g.solved || [];
        if (g.solved.some(x => x.by === m.id)) bad("You already got this one");
        if ((g.tries[m.id] || 0) >= TRIES) bad("No guesses left on this one");
        g.tries[m.id] = (g.tries[m.id] || 0) + 1;
        const ok = normGuess(t) === normGuess(g.answer);
        if (ok) g.solved.push({ by: m.id, ts: Date.now() });
        extra.guessOk = ok;
        break;
      }
      case "guessclose": {
        const m = me(), g = db.guesses.find(k => k.id === d.id) || bad("Puzzle not found");
        if (g.by !== m.id && !isAdmin()) bad("Not allowed");
        g.closed = !g.closed;
        break;
      }
      case "guessdel": {
        const m = me(), g = db.guesses.find(k => k.id === d.id) || bad("Puzzle not found");
        if (g.by !== m.id && !isAdmin()) bad("Not allowed");
        db.guesses = db.guesses.filter(k => k !== g);
        break;
      }

      /* ---- Parties: watch party, listening party, read-along, game night ---- */
      case "meetnew": {
        const m = me(), title = clip(d.title, 80), nt = clip(d.note, 300), at = Number(d.at);
        const type = PARTY_TYPES.includes(clip(d.type, 30)) ? clip(d.type, 30) : "Other 🎉";
        if (!title) bad("Say what you are doing first");
        if (!Number.isFinite(at) || at < Date.now() - DAY || at > Date.now() + 365 * DAY) bad("Pick a date within the next year");
        let club = "";
        if (d.club) { const c = C(clip(d.club, 20)); if (!c.members.includes(m.id)) bad("Join that club first"); club = c.id; }
        if (db.meets.filter(x => x.by === m.id && x.at > Date.now()).length >= 5) bad("You have 5 upcoming parties. Delete one first.");
        if (db.meets.length >= 300) bad("There are too many parties right now");
        db.meets.push({ id: id8(), by: m.id, title, type, at, note: nt, club, ts: Date.now(), going: [m.id], comments: [] });
        break;
      }
      case "meetjoin": {
        const m = me(), x = db.meets.find(k => k.id === d.id) || bad("Party not found");
        if (blockedSet(db, m.id).has(x.by)) bad("Not allowed");
        x.going = x.going || [];
        const i = x.going.indexOf(m.id);
        if (i >= 0) x.going.splice(i, 1); else { if (x.going.length >= 200) bad("This party is full"); x.going.push(m.id); }
        break;
      }
      case "meetcomment": {
        const m = me(), x = db.meets.find(k => k.id === d.id) || bad("Party not found"), t = clip(d.t, 200);
        if (!t) bad("Write a comment first");
        if (blockedSet(db, m.id).has(x.by)) bad("Not allowed");
        x.comments = x.comments || [];
        if (x.comments.length >= 200) bad("This party has too many comments");
        x.comments.push({ by: m.id, t, ts: Date.now() });
        break;
      }
      case "meetdelcomment": {
        const m = me(), x = db.meets.find(k => k.id === d.id) || bad("Party not found"), i = parseInt(d.i, 10), c = (x.comments || [])[i];
        if (!c) bad("Comment not found");
        if (c.by !== m.id && x.by !== m.id && !isAdmin()) bad("Not allowed");
        x.comments.splice(i, 1);
        break;
      }
      case "meetdel": {
        const m = me(), x = db.meets.find(k => k.id === d.id) || bad("Party not found");
        if (x.by !== m.id && !isAdmin()) bad("Not allowed");
        db.meets = db.meets.filter(k => k !== x);
        break;
      }

      /* ---- Challenges: admins set a goal, members join and tick their own progress ---- */
      case "savechallenge": {
        if (!isAdmin()) bad("Admins only");
        const title = clip(d.title, 80), desc = clip(d.desc, 300), unit = clip(d.unit, 20), goal = parseInt(d.goal, 10);
        if (!title) bad("Give the challenge a name first");
        if (!(goal >= 1 && goal <= 100)) bad("The goal must be a number from 1 to 100");
        if (d.id) {
          const k = db.challenges.find(x => x.id === d.id) || bad("Challenge not found");
          const wasDraft = stOf(k) === "draft";
          Object.assign(k, { title, desc, unit, goal, edited: true });
          Object.keys(k.prog || {}).forEach(u => { if (k.prog[u] > goal) k.prog[u] = goal; });
          if (wasDraft && !d.draft) { k.status = "live"; k.ts = Date.now(); }
          break;
        }
        if (db.challenges.length >= 50) bad("Delete some old challenges first");
        db.challenges.push({ id: id8(), title, desc, unit, goal, prog: {}, by: uid, ts: Date.now(), status: d.draft ? "draft" : "live" });
        break;
      }
      case "delchallenge": {
        if (!isAdmin()) bad("Admins only");
        db.challenges = db.challenges.filter(x => x.id !== d.id);
        break;
      }
      case "chjoin": {
        const m = me(), c = db.challenges.find(x => x.id === d.id) || bad("Challenge not found");
        if (!isLive(c)) bad("This challenge is not open");
        c.prog = c.prog || {};
        if (c.prog[m.id] !== undefined) delete c.prog[m.id]; else c.prog[m.id] = 0;
        break;
      }
      case "chtick": {
        const m = me(), c = db.challenges.find(x => x.id === d.id) || bad("Challenge not found");
        if (!isLive(c)) bad("This challenge is not open");
        c.prog = c.prog || {};
        if (c.prog[m.id] === undefined) bad("Join the challenge first");
        c.prog[m.id] = Math.max(0, Math.min(c.goal, c.prog[m.id] + (parseInt(d.d, 10) < 0 ? -1 : 1)));
        break;
      }

      case "mailtest": {
        if (!isOwner()) bad("Lead admin only");
        const m = me();
        try { await sendMail(m.email, "Tangerine test email", "Email is working.", "<p>Email is working. 🍊</p>"); extra.mail = "Test email sent to " + m.email + ". Check your inbox and spam."; }
        catch (e) { extra.mail = "Email failed: " + e.message; }
        break;
      }
      case "setcore": {
        if (!isOwner()) bad("Lead admin only");
        const t = U(db, d.id);
        if (!t) bad("Member not found");
        const want = Array.isArray(d.roles) ? d.roles : (d.role ? [d.role] : []);
        const roles = ["writer", "editor"].filter(r => want.includes(r));
        if (roles.length) db.core[t.id] = roles; else delete db.core[t.id];
        break;
      }
      case "fsave": {
        const m = me(), admin = isAdmin(), ed = isEditor(), roles = rolesOf(db, m.id);
        if (!roles.length && !admin) bad("Feature Picks is for the Editorial Team only");
        if (!d.id && !admin && !roles.includes("writer")) bad("You need the Writer role to write a piece");
        const n = cleanFeature(d);
        let author = m;
        if (d.as) {
          if (!admin) bad("Admins only");
          const h = clip(d.as, 20).toLowerCase().replace(/^@/, "");
          author = db.users.find(u => u.handle === h) || bad("Author not found");
          if (author.id !== m.id && !rolesOf(db, author.id).length) bad("That member is not on the Editorial Team");
        }
        let f;
        if (d.id) {
          f = F(d.id);
          if (f.by !== m.id && !ed) bad("You can only edit your own pieces");
          if (f.status === "published" && !ed) bad("Published pieces can only be changed by an editor");
          Object.assign(f, n, { edited: true });
          f.img = await putImg(f.img, d);
          if (!ed && f.status !== "pending") { f.status = "pending"; f.note = ""; }
        } else {
          f = { id: id8(), by: author.id, ...n, img: "", status: "pending", via: d.as ? "email" : "site", ts: Date.now(), publishedAt: 0, note: "" };
          f.img = await putImg("", d);
          db.features.push(f);
        }
        if (ed && d.publish) { f.status = "published"; f.publishedAt = Date.now(); f.note = ""; }
        if (!ed && f.status === "pending") {
          db.users.filter(u => isAdminU(db, u) || rolesOf(db, u.id).includes("editor")).forEach(rv => mails.push(() => sendMail(rv.email, "Feature Picks: new piece to review",
            `${author.name} (@${author.handle}) submitted "${f.title}" for Feature Picks.\n\nReview it here:\n${origin}/feature-picks`,
            `<p><b>${esc(author.name)}</b> (@${esc(author.handle)}) submitted <b>${esc(f.title)}</b> for Feature Picks.</p><p><a href="${origin}/feature-picks">Review it</a></p>`)));
        }
        break;
      }
      case "fdecide": {
        if (!isEditor()) bad("Editors only");
        const f = F(d.id), to = d.to;
        if (!["published", "rejected", "pending"].includes(to)) bad("Unknown status");
        f.status = to; f.note = clip(d.note, 500);
        f.publishedAt = to === "published" ? Date.now() : 0;
        const au = U(db, f.by);
        if (au && to !== "pending") {
          const ok = to === "published", subj = ok ? "Your Feature Picks piece is live" : "Feedback on your Feature Picks piece";
          const body = ok ? `"${f.title}" has been published on Feature Picks.\n${origin}/feature-picks` : `"${f.title}" was not published this time.${f.note ? "\n\nEditor's note: " + f.note : ""}\n\nYou can edit it and send it again.`;
          mails.push(() => sendMail(au.email, subj, body, "<p>" + esc(body).replace(/\n/g, "<br>") + "</p>"));
        }
        break;
      }
      case "fdelete": {
        const m = me(), f = F(d.id);
        if (!isEditor() && !(f.by === m.id && f.status !== "published")) bad("Not allowed");
        if (f.img) { try { await redis.del("tg:img:" + f.img); } catch (e) { console.error(e.message); } }
        db.features = db.features.filter(x => x.id !== f.id);
        break;
      }
      case "setadmin": {
        if (!isOwner()) bad("Only the owner can change the admin list");
        const t = U(db, d.id);
        if (!t) bad("Member not found");
        if (isAdminHandle(t.handle)) bad("That person is already an owner");
        const i = db.admins.indexOf(t.id);
        if (d.on && i < 0) db.admins.push(t.id);
        if (!d.on && i >= 0) db.admins.splice(i, 1);
        break;
      }
      case "setmod": {
        if (!isOwner()) bad("Only the lead admin can change the mod list");
        const t = U(db, d.id);
        if (!t) bad("Member not found");
        const i = db.mods.indexOf(t.id);
        if (d.on && i < 0) db.mods.push(t.id);
        if (!d.on && i >= 0) db.mods.splice(i, 1);
        break;
      }
      case "setbanner": {
        if (!isOwner()) bad("Lead admin only");
        const title = clip(d.title, 100), text = clip(d.text, 1000);
        if (!title && text) bad("Add a headline for the announcement");
        db.banner = title ? { title, text, pub: d.pub !== false, ts: Date.now() } : null;
        break;
      }
      /* ---- CHANGED: weekly prompts can be saved as drafts ---- */
      case "saveprompt": {
        if (!isAdmin()) bad("Admins only");
        const title = clip(d.title, 100);
        if (!title) bad("Write the prompt first");
        if (d.id) {
          const k = db.prompts.find(x => x.id === d.id) || bad("Prompt not found");
          const wasDraft = stOf(k) === "draft";
          Object.assign(k, { title, desc: clip(d.desc, 300), edited: true });
          if (wasDraft && !d.draft) { k.status = "live"; k.ts = Date.now(); }
          break;
        }
        if (db.prompts.length >= 100) bad("Delete some old prompts first");
        db.prompts.push({ id: id8(), title, desc: clip(d.desc, 2000), by: uid, ts: Date.now(), status: d.draft ? "draft" : "live" });
        break;
      }
      case "delprompt": {
        if (!isAdmin()) bad("Admins only");
        db.prompts = db.prompts.filter(x => x.id !== d.id);
        break;
      }

      /* ---- Seasonal events (admins): awards predictions, Wrapped, horror week, custom. Can be saved as drafts. ---- */
      case "saveevent": {
        if (!isAdmin()) bad("Admins only");
        const title = clip(d.title, 80), desc = clip(d.desc, 2000);
        const kind = EVENT_KINDS.includes(d.kind) ? d.kind : "custom";
        if (!title) bad("Give the event a name first");
        if (d.id) {
          const k = db.events.find(x => x.id === d.id) || bad("Event not found");
          const wasDraft = stOf(k) === "draft";
          Object.assign(k, { title, desc, kind, edited: true });
          if (wasDraft && !d.draft) { k.status = "live"; k.ts = Date.now(); }
          break;
        }
        if (db.events.length >= 100) bad("Delete some old events first");
        db.events.push({ id: id8(), title, desc, kind, by: uid, ts: Date.now(), status: d.draft ? "draft" : "live" });
        break;
      }
      case "delevent": {
        if (!isAdmin()) bad("Admins only");
        db.events = db.events.filter(x => x.id !== d.id);
        db.posts.forEach(p => { if (p.event === d.id) delete p.event; });
        evCleanup(db);
        break;
      }

      /* ---- CHANGED: polls and This or that can be saved as drafts (drafts may be incomplete) ---- */
      case "savepoll": {
        if (!isAdmin()) bad("Admins only");
        const old = d.id ? (db.polls.find(x => x.id === d.id) || bad("Poll not found")) : null;
        const kind = old ? old.kind : (d.kind === "thisthat" ? "thisthat" : "poll"), q = clip(d.q, 120);
        const lines = (Array.isArray(d.options) ? d.options : []).map(x => clip(x, 100)).filter(Boolean);
        if (!q) bad("Write the question or title first");
        if (!old && db.polls.length >= 100) bad("Delete some old polls first");
        const wasDraft = !!old && stOf(old) === "draft";
        const draft = (!old || wasDraft) && !!d.draft;
        let options = [], pairs;
        if (kind === "thisthat") {
          pairs = lines.map(x => x.split("|").map(y => clip(y, 40))).map(a => [a[0] || "", a[1] || ""]).filter(a => a[0] || a[1]);
          if (!draft) {
            if (pairs.length !== lines.length || pairs.some(a => !a[0] || !a[1])) bad("Each line needs two choices with a | between them, like: Pizza | Burgers");
            if (pairs.length < 3 || pairs.length > 9) bad("This or that needs 3 to 9 lines (you have " + pairs.length + ")");
          } else if (pairs.length > 9) bad("This or that can have up to 9 lines");
        } else {
          options = lines.map(x => clip(x, 60)).slice(0, 6);
          if (!draft && options.length < 2) bad("Add at least 2 options, one per line");
        }
        if (old) {
          Object.assign(old, { q, options, pairs, edited: true });
          if (wasDraft && !draft) { old.status = "live"; old.ts = Date.now(); }
          break;
        }
        db.polls.push({ id: id8(), by: uid, q, kind, options, pairs, votes: {}, ts: Date.now(), closed: false, status: draft ? "draft" : "live" });
        break;
      }
      case "pollvote": {
        const m = me(), l = db.polls.find(x => x.id === d.id) || bad("Poll not found");
        /* CHANGED: drafts and archived polls cannot be voted on */
        if (l.closed || !isLive(l)) bad("This is closed");
        const i = parseInt(d.i, 10);
        if (l.kind === "thisthat") {
          const c = parseInt(d.c, 10);
          if (!(i >= 0 && i < l.pairs.length) || (c !== 0 && c !== 1)) bad("Pick one");
          const v = l.votes[m.id] && typeof l.votes[m.id] === "object" ? l.votes[m.id] : (l.votes[m.id] = {});
          v[i] = c;
        } else {
          if (!(i >= 0 && i < l.options.length)) bad("Pick an option");
          l.votes[m.id] = i;
        }
        break;
      }
      case "pollclose": {
        if (!isAdmin()) bad("Admins only");
        const l = db.polls.find(x => x.id === d.id) || bad("Poll not found");
        l.closed = !l.closed;
        break;
      }
      case "delpoll": {
        if (!isAdmin()) bad("Admins only");
        db.polls = db.polls.filter(x => x.id !== d.id);
        break;
      }
      /* ---- CHANGED: bingo cards can be saved as drafts (a draft may have fewer than 25 squares) ---- */
      case "savebingo": {
        if (!isAdmin()) bad("Admins only");
        const title = clip(d.title, 80), cells = (Array.isArray(d.cells) ? d.cells : []).map(x => clip(x, 40)).filter(Boolean);
        if (!title) bad("Give the bingo card a title");
        const old = d.id ? (db.bingos.find(x => x.id === d.id) || bad("Bingo card not found")) : null;
        const wasDraft = !!old && stOf(old) === "draft";
        const draft = (!old || wasDraft) && !!d.draft;
        if (!draft && cells.length !== 25) bad("A bingo card needs exactly 25 squares, one per line (you have " + cells.length + ")");
        if (cells.length > 25) bad("A bingo card can have at most 25 squares (you have " + cells.length + ")");
        if (old) {
          Object.assign(old, { title, cells, edited: true });
          if (wasDraft && !draft) { old.status = "live"; old.ts = Date.now(); }
          break;
        }
        if (db.bingos.length >= 50) bad("Delete some old bingo cards first");
        db.bingos.push({ id: id8(), by: uid, title, cells, marks: {}, ts: Date.now(), status: draft ? "draft" : "live" });
        break;
      }
      case "delbingo": {
        if (!isAdmin()) bad("Admins only");
        db.bingos = db.bingos.filter(x => x.id !== d.id);
        break;
      }
      case "bingomark": {
        const m = me(), l = db.bingos.find(x => x.id === d.id) || bad("Bingo card not found");
        /* CHANGED: drafts and archived cards cannot be played */
        if (!isLive(l)) bad("This card is not open");
        const i = parseInt(d.i, 10);
        if (!(i >= 0 && i < 25)) bad("Pick a square");
        const a2 = l.marks[m.id] || (l.marks[m.id] = []), k = a2.indexOf(i);
        if (k >= 0) a2.splice(k, 1); else a2.push(i);
        break;
      }
      case "bingoshare": {
        const m = me(), l = db.bingos.find(x => x.id === d.id) || bad("Bingo card not found");
        m.bingoShares = (m.bingoShares || []).filter(x => x.id !== l.id);
        m.bingoShares.push({ id: l.id, title: l.title, cells: l.cells, marks: (l.marks[m.id] || []).slice(), ts: Date.now() });
        if (m.bingoShares.length > 20) m.bingoShares.shift();
        break;
      }
      case "bingounshare": {
        const m = me();
        m.bingoShares = (m.bingoShares || []).filter(x => x.id !== d.id);
        break;
      }
      /* ---- CHANGED: share This or that answers on the member's profile (public) ---- */
      case "thatshare": {
        const m = me(), l = db.polls.find(x => x.id === d.id && x.kind === "thisthat") || bad("This or that not found");
        const v = l.votes[m.id] && typeof l.votes[m.id] === "object" ? l.votes[m.id] : {};
        const pairs = l.pairs.map((pr, i) => ({ a: pr[0], b: pr[1], c: v[i] === 0 || v[i] === 1 ? v[i] : -1 }));
        if (!pairs.some(p => p.c >= 0)) bad("Pick at least one answer first");
        m.thatShares = (m.thatShares || []).filter(x => x.id !== l.id);
        m.thatShares.push({ id: l.id, q: l.q, pairs, ts: Date.now() });
        if (m.thatShares.length > 20) m.thatShares.shift();
        break;
      }
      case "thatunshare": {
        const m = me();
        m.thatShares = (m.thatShares || []).filter(x => x.id !== d.id);
        break;
      }
      case "report": {
        const m = me(), kind = d.k === "comment" ? "comment" : "post", p = P(d.id);
        const i = kind === "comment" ? +d.i : undefined;
        /* CHANGED: reasons are Spoiler, Plagiarism, Bullying or harassment, Others (Others needs a short written detail) */
        const reason = REPORT_REASONS.includes(d.reason) ? d.reason : bad("Pick a reason");
        const target = kind === "comment" ? p.comments[i] : p;
        if (!target) bad("Comment not found");
        if (target.by === m.id) bad("You cannot report your own " + kind);
        const detail = reason === "Others" ? clip(d.detail, 200) : "";
        if (reason === "Others" && !detail) bad("Tell us a little about what happened");
        if (db.reports.some(r => r.by === m.id && r.pid === p.id && r.i === i && r.kind === kind)) break;
        db.reports.push({ id: id8(), kind, by: m.id, pid: p.id, i, reason, detail, ts: Date.now() });
        if (db.reports.length > 200) db.reports.shift();
        break;
      }
      case "dismissreport": if (!isAdmin() && !isModU(db, uid && U(db, uid))) bad("Admins and mods only"); db.reports = db.reports.filter(r => r.id !== d.id); break;
      case "block": {
        const m = me(), t = U(db, d.id);
        if (!t || t.id === m.id) bad("Cannot block that account");
        const i = m.blocked.indexOf(t.id);
        if (i >= 0) m.blocked.splice(i, 1);
        else { m.blocked.push(t.id); m.following = m.following.filter(x => x !== t.id); t.following = t.following.filter(x => x !== m.id); }
        break;
      }
      case "warn": {
        if (!isAdmin()) bad("Admins only");
        const m = me(), t = U(db, d.id);
        if (!t || t.id === m.id) bad("Cannot warn that account");
        if (isAdminU(db, t)) bad("You cannot warn an admin");
        /* CHANGED: "Not kind" is now "Unkind behavior" and "Crime" is now "Illegal content". Old names from older screens still work. */
        const want = REASON_OLD[d.reason] || d.reason;
        const reason = REASONS.includes(want) ? want : bad("Pick a reason");
        t.warned = Date.now(); t.warnReason = reason;
        t.notes.unshift({ id: id8(), kind: "warn", from: m.id, text: reason, ts: Date.now(), read: false });
        if (t.notes.length > 100) t.notes.length = 100;
        break;
      }
      case "suspend": {
        const m = me(), t = U(db, d.id);
        if (!isOwner()) bad("Lead admin only");
        if (!t || t.id === m.id) bad("Cannot suspend that account");
        const i = db.suspended.indexOf(t.id);
        if (i >= 0) db.suspended.splice(i, 1); else { if (!t.warned) bad("Warn this person first. Everyone gets one chance."); db.suspended.push(t.id); t.everSuspended = true; dropSessions(db, t.id); }
        break;
      }
      case "evact": evCase({ db, d, uid, admin: isAdmin(), bad, id8, clip, blockedSet }); break;
      default: bad("Unknown action");
    }
  } catch (e) {
    if (e instanceof E) return send({ error: e.message });
    console.error(e);
    return send({ error: "Something went wrong, try again" });
  }
  if (a === "tpage" || a === "tpagedrop") return send({ ok: true, ...extra });
  /* BACKUP: send only the backup data, no site state, and never save */
  if (a === "backup" || a === "backupimg") return send({ ok: true, ...extra });
  if (dirty) await save(db, raw);
  if (mails.length) await Promise.allSettled(mails.map(f => f()));
  return send(out(db, uid, extra));
}
const NO_LOCK = new Set(["state", "club", "tpage", "tpagedrop", "backup", "backupimg"]);
async function withLock(fn) {
  const tok = randomUUID();
  let got = false;
  for (let i = 0; i < 40 && !got; i++) {
    got = (await redis.set("tg:lock", tok, { nx: true, px: 15000 })) === "OK";
    if (!got) await new Promise(r => setTimeout(r, 100 + Math.random() * 150));
  }
  if (!got) return null;
  try { return await fn(); }
  finally { try { if ((await redis.get("tg:lock")) === tok) await redis.del("tg:lock"); } catch (e) {} }
}
export default async function handler(req, res) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const a = b && typeof b === "object" ? String(b.a || "") : "";
  if (req.method !== "POST" || NO_LOCK.has(a)) return run(req, res);
  const r = await withLock(() => run(req, res));
  if (r === null) {
    res.setHeader("content-type", "application/json");
    res.status(200).send(JSON.stringify({ error: "The site is busy, please try again" }));
  }
}
