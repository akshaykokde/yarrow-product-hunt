/* Yarrow Runway server. Zero dependencies: Node 22.13+ (built-in http, sqlite, fetch).
   - Serves the site from ./public
   - POST /api/understand   plain words -> structured facts (rules first, optional AI)
   - POST /api/waitlist     hiring-team waitlist (SQLite)
   - GET  /api/waitlist/count
   - POST /api/feedback     "was this right?" counts, no text stored
   - GET  /api/admin/waitlist.csv  (Authorization: Bearer ADMIN_TOKEN)
   - GET  /api/health
   Privacy: what people type into the checker is never stored or logged. */
import http from "node:http";
import { readFile, stat, mkdir } from "node:fs/promises";
import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { parseSituation, nextQuestion, RULES_VERSION } from "./public/engine.js";
import { understandWithAI, aiLabel } from "./lib/ai.js";
import { makeStore, storeName } from "./lib/waitlist.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const TRUST_PROXY = process.env.TRUST_PROXY === "1";


/* ---------- database ---------- */
await mkdir(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, "yarrow.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT, company TEXT, role TEXT, company_size TEXT, intl_hires TEXT, ats TEXT, note TEXT,
    source TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS feedback (
    day TEXT NOT NULL, verdict TEXT NOT NULL, status TEXT NOT NULL, how TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, verdict, status, how)
  );`);
const q = {
  findByEmail: db.prepare("SELECT id FROM waitlist WHERE email = ?"),
  insert: db.prepare(`INSERT INTO waitlist (email, name, company, role, company_size, intl_hires, ats, note, source)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  position: db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE id <= ?"),
  count: db.prepare("SELECT COUNT(*) AS n FROM waitlist"),
  all: db.prepare("SELECT * FROM waitlist ORDER BY id"),
  feedback: db.prepare(`INSERT INTO feedback (day, verdict, status, how, n) VALUES (date('now'), ?, ?, ?, 1)
                        ON CONFLICT(day, verdict, status, how) DO UPDATE SET n = n + 1`)
};

const store = makeStore(q);

/* ---------- helpers ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
};
function send(res, status, body, headers = {}) {
  const isObj = typeof body === "object" && !Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY, "content-type": isObj ? "application/json" : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
function clientIp(req) {
  if (TRUST_PROXY && req.headers["x-forwarded-for"]) return String(req.headers["x-forwarded-for"]).split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}
/* fixed-window rate limit kept in memory; only a hash of the IP, never stored on disk */
const buckets = new Map();
function limited(req, key, max, windowMs) {
  const id = key + ":" + createHash("sha256").update(clientIp(req)).digest("hex").slice(0, 16);
  const now = Date.now(), b = buckets.get(id);
  if (!b || now > b.reset) { buckets.set(id, { n: 1, reset: now + windowMs }); return false; }
  b.n += 1; return b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60_000).unref();
async function readJson(req, max = 4096) {
  if (!String(req.headers["content-type"] || "").includes("application/json")) throw Object.assign(new Error("json required"), { status: 415 });
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error("too large"), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}
const clean = (v, n = 120) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const ROLES = ["Recruiter", "Head of people or HR", "Founder or executive", "Hiring manager", "Immigration attorney", "Other"];
const SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"];
const HIRES = ["0", "1-5", "6-20", "21+"];
const ATS = ["Ashby", "Greenhouse", "Lever", "Workable", "Rippling", "Workday", "Other", "None"];
const pick = (v, list) => list.includes(v) ? v : "";

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname;
  if (p === "/api/health" && req.method === "GET") return send(res, 200, { ok: true, rules: RULES_VERSION, ai: aiLabel(), waitlist: storeName });

  if (p === "/api/understand" && req.method === "POST") {
    if (limited(req, "u", 30, 60_000)) return send(res, 429, { error: "Too many requests. Wait a minute and try again." });
    const body = await readJson(req);
    const text = clean(body.text, 1200);
    if (!text) return send(res, 400, { error: "Write a sentence about your work authorization." });
    const local = parseSituation(text);
    const parsed = await understandWithAI(text, local);
    return send(res, 200, { parsed, next: nextQuestion(parsed), rules: RULES_VERSION });
  }

  if (p === "/api/waitlist" && req.method === "POST") {
    if (limited(req, "w", 6, 60_000)) return send(res, 429, { error: "Too many sign-ups from this connection. Try again in a minute." });
    const b = await readJson(req);
    if (clean(b.website)) return send(res, 200, { ok: true, position: null }); // honeypot: pretend success
    const email = clean(b.email, 254).toLowerCase();
    if (!EMAIL.test(email)) return send(res, 400, { error: "Enter a valid work email.", field: "email" });
    if (b.consent !== true) return send(res, 400, { error: "Please agree to be contacted about Yarrow.", field: "consent" });
    const entry = { email, name: clean(b.name, 80), company: clean(b.company, 120), role: pick(b.role, ROLES), size: pick(b.size, SIZES),
      hires: pick(b.hires, HIRES), ats: pick(b.ats, ATS), note: clean(b.note, 500), source: clean(b.source, 80) };
    try {
      const out = await store.save(entry);
      return send(res, out.already ? 200 : 201, { ok: true, already: out.already, position: out.position });
    } catch (e) {
      console.error(new Date().toISOString(), `waitlist (${storeName}) failed:`, e.message);
      return send(res, 502, { error: "We couldn't save that just now. Please try again in a minute." });
    }
  }

  if (p === "/api/waitlist/count" && req.method === "GET") {
    const count = await store.count().catch(() => 0);
    return send(res, 200, { count }, { "cache-control": "public, max-age=60" });
  }

  if (p === "/api/feedback" && req.method === "POST") {
    if (limited(req, "f", 20, 60_000)) return send(res, 429, { error: "Too many requests." });
    const b = await readJson(req, 512);
    const verdict = b.verdict === "right" ? "right" : b.verdict === "wrong" ? "wrong" : "";
    if (!verdict) return send(res, 400, { error: "verdict must be right or wrong" });
    q.feedback.run(verdict, clean(b.status, 40) || "unknown", b.how === "ai" ? "ai" : "rules");
    return send(res, 200, { ok: true });
  }

  if (p === "/api/admin/waitlist.csv" && req.method === "GET") {
    const given = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
    const want = Buffer.from(ADMIN_TOKEN);
    if (!ADMIN_TOKEN || given.length !== want.length || !timingSafeEqual(given, want)) return send(res, 404, "Not found");
    const rows = q.all.all();
    const cols = ["id", "created_at", "email", "name", "company", "role", "company_size", "intl_hires", "ats", "note", "source"];
    const csvCell = v => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [cols.join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\n");
    return send(res, 200, csv, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=waitlist.csv" });
  }
  return send(res, 404, { error: "Not found" });
}

/* ---------- static files ---------- */
const ROUTES = { "/": "index.html", "/teams": "teams.html", "/privacy": "privacy.html", "/admin": "admin.html" };
async function serveStatic(req, res, url) {
  let rel = ROUTES[url.pathname] || decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, "Not found");
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error("not a file");
    const ext = path.extname(file);
    const body = await readFile(file);
    res.writeHead(200, { ...SECURITY, "content-type": MIME[ext] || "application/octet-stream",
      "cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    const body = await readFile(path.join(PUBLIC, "404.html")).catch(() => "Not found");
    res.writeHead(404, { ...SECURITY, "content-type": "text/html; charset=utf-8" }); res.end(body);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return await serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Something went wrong." });
    if (!e.status) console.error(new Date().toISOString(), req.method, url.pathname, e.message);
  }
});
server.listen(PORT, () => console.log(`Yarrow Runway on http://localhost:${PORT}  (${aiLabel()}, waitlist: ${storeName}, ${RULES_VERSION})`));
const stop = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
