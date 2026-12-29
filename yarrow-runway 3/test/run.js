/* End-to-end API tests. Run: npm test
   Starts the server twice: rules-only, and with a mock OpenAI-compatible model (like a local Ollama). */
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let pass = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); pass++; console.log("  ✓", msg); };

function start(env, port) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), ...env } });
    p.stdout.on("data", d => { if (String(d).includes("Yarrow Runway on")) resolve(p); });
    p.stderr.on("data", d => process.stderr.write(d));
    p.on("exit", c => reject(new Error("server exited " + c)));
  });
}
const j = (port, p, body, headers = {}) => fetch(`http://localhost:${port}${p}`, body === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function rulesOnly() {
  console.log("Rules-only server");
  const port = 8181, data = mkdtempSync(path.join(tmpdir(), "yr-"));
  const srv = await start({ DATA_DIR: data, ADMIN_TOKEN: "test-token-123", AI_PROVIDER: "none" }, port);
  try {
    let r = await j(port, "/api/health"); let b = await r.json();
    ok(r.status === 200 && b.ai === "rules-only", "health reports rules-only");
    ok(r.headers.get("content-security-policy")?.includes("default-src 'self'"), "security headers set");

    r = await j(port, "/api/understand", { text: "I'm on STEM OPT. My work permit is valid until February 14, 2027." }); b = await r.json();
    ok(b.parsed.status === "F-1 STEM OPT" && b.parsed.until === "2027-02-14" && b.next === null, "understands STEM OPT + date");
    r = await j(port, "/api/understand", { text: "h1b, valid till 03/15/2028" }); b = await r.json();
    ok(b.parsed.status === "H-1B" && b.next && b.next.key === "firstH1b", "asks for first H-1B when missing");
    r = await j(port, "/api/understand", { text: "" }); ok(r.status === 400, "empty text rejected");
    r = await fetch(`http://localhost:${port}/api/understand`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x".repeat(6000) }) });
    ok(r.status === 413, "oversized body rejected");

    r = await j(port, "/api/waitlist", { email: "not-an-email", consent: true }); b = await r.json();
    ok(r.status === 400 && b.field === "email", "bad email rejected");
    r = await j(port, "/api/waitlist", { email: "a@acme.com" }); ok(r.status === 400, "consent required");
    r = await j(port, "/api/waitlist", { email: "Ana@Acme.com", company: "Acme", role: "Recruiter", size: "11-50", hires: "1-5", ats: "Ashby", consent: true, source: "producthunt.com", note: "=HYPERLINK(\"x\")" }); b = await r.json();
    ok(r.status === 201 && b.position === 1, "first sign-up gets #1");
    r = await j(port, "/api/waitlist", { email: "ana@acme.com", consent: true }); b = await r.json();
    ok(b.already === true && b.position === 1, "duplicate email returns same place");
    r = await j(port, "/api/waitlist", { email: "bob@beta.io", role: "Not a real role", consent: true }); b = await r.json();
    ok(b.position === 2, "second sign-up gets #2");
    r = await j(port, "/api/waitlist", { email: "bot@spam.io", consent: true, website: "http://spam" }); b = await r.json();
    ok(r.status === 200 && b.position === null, "honeypot silently ignored");
    r = await j(port, "/api/waitlist/count"); b = await r.json(); ok(b.count === 2, "count is 2 (bot not saved)");

    r = await j(port, "/api/admin/waitlist.csv"); ok(r.status === 404, "admin CSV hidden without token");
    r = await j(port, "/api/admin/waitlist.csv", undefined, { authorization: "Bearer test-token-123" }); const csv = await r.text();
    ok(r.status === 200 && csv.includes("ana@acme.com") && csv.includes("producthunt.com"), "admin CSV with token");
    ok(csv.includes("'=HYPERLINK"), "CSV formula injection neutralized");
    ok(!csv.includes("Not a real role"), "unknown select values dropped");

    r = await j(port, "/api/feedback", { verdict: "right", status: "H-1B", how: "rules" }); ok(r.status === 200, "feedback counted");
    r = await j(port, "/api/feedback", { verdict: "maybe" }); ok(r.status === 400, "bad feedback rejected");

    let limitedHit = false;
    for (let i = 0; i < 8; i++) { const x = await j(port, "/api/waitlist", { email: `u${i}@x.io`, consent: true }); if (x.status === 429) limitedHit = true; }
    ok(limitedHit, "waitlist rate limit kicks in");

    for (const [p, ct] of [["/", "text/html"], ["/teams", "text/html"], ["/privacy", "text/html"], ["/engine.js", "text/javascript"], ["/app.js", "text/javascript"], ["/styles.css", "text/css"], ["/favicon.svg", "image/svg+xml"], ["/admin", "text/html"], ["/og.png", "image/png"]]) {
      r = await fetch(`http://localhost:${port}${p}`); ok(r.status === 200 && (r.headers.get("content-type") || "").startsWith(ct), `serves ${p}`);
    }
    r = await fetch(`http://localhost:${port}/..%2f..%2fserver.js`); ok(r.status === 404, "path traversal blocked");
    r = await fetch(`http://localhost:${port}/nope`); ok(r.status === 404, "404 page");
  } finally { srv.kill("SIGTERM"); }
}

async function withMockModel() {
  console.log("Server with a mock OpenAI-compatible model");
  let lastPrompt = "";
  const mock = http.createServer((req, res) => {
    let s = ""; req.on("data", c => s += c); req.on("end", () => {
      const body = JSON.parse(s); lastPrompt = body.messages[0].content;
      const words = lastPrompt.split("Their words:")[1] || "";
      let out = { choice: "", status: "", until: "", firstH1b: "", i140: "", location: "in_us" };
      if (/hb visa thing/i.test(words)) out = { choice: "needs", status: "H-1B", until: "2028-01-31", firstH1b: "2022-05-01", i140: "no", location: "in_us" };
      if (/stem/i.test(words)) out = { choice: "permit", status: "F-1 OPT", until: "2030-01-01", firstH1b: "", i140: "", location: "in_us" }; // deliberately wrong
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Here you go: " + JSON.stringify(out) } }] }));
    });
  }).listen(8199);
  const port = 8182, data = mkdtempSync(path.join(tmpdir(), "yr-"));
  const srv = await start({ DATA_DIR: data, AI_PROVIDER: "openai-compatible", AI_BASE_URL: "http://localhost:8199/v1", AI_MODEL: "llama3.1:8b" }, port);
  try {
    let r = await j(port, "/api/health"); let b = await r.json(); ok(b.ai === "openai-compatible:llama3.1:8b", "health reports the model");
    r = await j(port, "/api/understand", { text: "my hb visa thing runs out end of jan 2028, started may 2022, no 140" }); b = await r.json();
    ok(b.parsed.how === "ai" && b.parsed.status === "H-1B" && b.parsed.firstH1b === "2022-05-01", "AI fills what rules missed");
    r = await j(port, "/api/understand", { text: "I'm on STEM OPT until February 14, 2027" }); b = await r.json();
    ok(b.parsed.status === "F-1 STEM OPT" && b.parsed.until === "2027-02-14", "explicit words beat a wrong AI answer");
    ok(lastPrompt.includes("Never infer or record citizenship"), "prompt forbids inferring citizenship");
    mock.close();
    r = await j(port, "/api/understand", { text: "I have an H-4 EAD valid through May 31, 2027" }); b = await r.json();
    ok(b.parsed.how === "rules" && b.parsed.status === "H-4 EAD", "falls back to rules when the model is down");
  } finally { srv.kill("SIGTERM"); mock.close(); }
}

async function withSheet() {
  console.log("Server sending the waitlist to a mock Google Sheet");
  const rows = [];
  const mock = http.createServer((req, res) => {
    if (req.method === "POST") { // Apps Script answers POST with a redirect, then serves the result
      let s = ""; req.on("data", c => s += c); req.on("end", () => {
        const d = JSON.parse(s); let o;
        if (d.secret !== "sheet-secret") o = { ok: false, error: "forbidden" };
        else { const i = rows.indexOf(d.email); if (i >= 0) o = { ok: true, already: true, position: i + 1 }; else { rows.push(d.email); o = { ok: true, position: rows.length }; } }
        res.writeHead(302, { location: "/echo?o=" + encodeURIComponent(JSON.stringify(o)) }); res.end();
      });
    } else { const o = new URL(req.url, "http://x").searchParams.get("o"); res.writeHead(200, { "content-type": "application/json" }); res.end(o); }
  }).listen(8198);
  const port = 8183, data = mkdtempSync(path.join(tmpdir(), "yr-"));
  const srv = await start({ DATA_DIR: data, WAITLIST_SHEET_URL: "http://localhost:8198/exec", WAITLIST_SHEET_SECRET: "sheet-secret" }, port);
  try {
    let r = await j(port, "/api/waitlist", { email: "Ana@Acme.com", consent: true, company: "Acme" }); let b = await r.json();
    ok(r.status === 201 && b.position === 1 && rows[0] === "ana@acme.com", "sign-up lands in the sheet (through Google's redirect)");
    r = await j(port, "/api/waitlist", { email: "ana@acme.com", consent: true }); b = await r.json();
    ok(b.already === true && b.position === 1, "sheet dedupes by email");
    mock.close(); await new Promise(r2 => setTimeout(r2, 100));
    r = await j(port, "/api/waitlist", { email: "c@d.io", consent: true }); b = await r.json();
    ok(r.status === 502 && /try again/.test(b.error), "clear error if the sheet is unreachable");
  } finally { srv.kill("SIGTERM"); mock.close(); }
}

async function withSupabase() {
  console.log("Server sending the waitlist to a mock Supabase");
  const rows = []; let lastHeaders = {};
  const mock = http.createServer((req, res) => {
    let s = ""; req.on("data", c => s += c); req.on("end", () => {
      lastHeaders = req.headers;
      if (req.headers.apikey !== "sb_secret_test") { res.writeHead(401); return res.end("{}"); }
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/rest/v1/rpc/join_waitlist") {
        const d = JSON.parse(s), e = d.p_email.toLowerCase(), i = rows.indexOf(e);
        if (i >= 0) return res.end(JSON.stringify({ ok: true, already: true, position: i + 1 }));
        rows.push(e); return res.end(JSON.stringify({ ok: true, already: false, position: rows.length }));
      }
      if (req.url === "/rest/v1/rpc/waitlist_count") return res.end(String(rows.length));
      res.end("{}");
    });
  }).listen(8197);
  const port = 8184, data = mkdtempSync(path.join(tmpdir(), "yr-"));
  const srv = await start({ DATA_DIR: data, SUPABASE_URL: "http://localhost:8197/", SUPABASE_SECRET_KEY: "sb_secret_test" }, port);
  try {
    let r = await j(port, "/api/health"); let b = await r.json(); ok(b.waitlist === "supabase", "health reports Supabase");
    r = await j(port, "/api/waitlist", { email: "Ana@Acme.com", consent: true, company: "Acme" }); b = await r.json();
    ok(r.status === 201 && b.position === 1 && rows[0] === "ana@acme.com", "sign-up lands in Supabase");
    ok(!lastHeaders.authorization, "new-style secret key sent only as apikey");
    r = await j(port, "/api/waitlist", { email: "ana@acme.com", consent: true }); b = await r.json();
    ok(b.already === true && b.position === 1, "Supabase dedupes by email");
    await j(port, "/api/waitlist", { email: "zed@z.io", consent: true });
    r = await j(port, "/api/waitlist/count"); b = await r.json(); ok(b.count === 2, "count comes from Supabase");
    mock.close(); await new Promise(r2 => setTimeout(r2, 100));
    r = await j(port, "/api/waitlist", { email: "c@d.io", consent: true }); ok(r.status === 502, "clear error if Supabase is unreachable");
  } finally { srv.kill("SIGTERM"); mock.close(); }
}

await rulesOnly();
await withMockModel();
await withSheet();
await withSupabase();
console.log(`\nAll ${pass} checks passed.`);
