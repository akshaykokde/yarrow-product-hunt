/* Yarrow Runway: checker page */
import { parseSituation, nextQuestion, runwayFor, yarrowMark, ALL_STATUSES, STATUS_OPTIONS, COST_TIME, SOURCES, RULES_VERSION, parseISO, iso, fmt, addDays, todayUTC } from "./engine.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), 2600); }
$$("[data-mark]").forEach(el => { el.innerHTML = yarrowMark(+el.dataset.mark); el.style.display = "inline-flex"; });
$("#rulesVer").textContent = `${RULES_VERSION}.`;

const STARTS = [["I'm on an H-1B", "I'm on an H-1B, valid until "], ["I'm on OPT or STEM OPT", "I'm on STEM OPT. My work permit ends "], ["H-4 EAD", "I have an H-4 EAD valid until "], ["I'm not sure", "I'm not sure. "]];
const EXAMPLES = [
  "I'm on STEM OPT. My work permit is valid until February 14, 2027.",
  "H-1B valid until August 31, 2027. My first H-1B was in February 2021. No I-140 yet.",
  "H-1B through Sept 30, 2027, first H-1B started October 2021, I-140 approved.",
  "I'd come on a TN as a Canadian. I'm living in Toronto right now."
];
const PERMITS = STATUS_OPTIONS.permit;
const S = { text: "", parsed: null, how: "rules", start: "", shared: false, voted: false };

/* ---------- step 1: say it ---------- */
$("#starts").innerHTML = STARTS.map(([l], i) => `<button type="button" data-start="${i}">${esc(l)}</button>`).join("");
$("#examples").innerHTML = EXAMPLES.map((e, i) => `<button type="button" data-ex="${i}">${esc(e.length > 52 ? e.slice(0, 50) + "…" : e)}</button>`).join("");
$("#starts").addEventListener("click", e => { const b = e.target.closest("[data-start]"); if (!b) return; const t = $("#say"); t.value = STARTS[+b.dataset.start][1]; t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
$("#examples").addEventListener("click", e => { const b = e.target.closest("[data-ex]"); if (!b) return; $("#say").value = EXAMPLES[+b.dataset.ex]; submitSay(); });
$("#sayForm").addEventListener("submit", e => { e.preventDefault(); submitSay(); });
$("#againBtn").addEventListener("click", reset);

async function understand(text) {
  try {
    const r = await fetch("api/understand", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(12000) });
    if (r.status === 429 || r.status === 400) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || "Try again in a minute."), { user: true }); }
    if (!r.ok) throw new Error("server");
    const j = await r.json();
    if (!j.parsed) throw new Error("bad");
    return j.parsed;
  } catch (e) {
    if (e.user) throw e;
    return { ...parseSituation(text), how: "rules" }; /* offline: same rules run in the browser */
  }
}
async function submitSay() {
  const text = $("#say").value.trim(), err = $("#sayErr"), btn = $("#goBtn");
  if (!text) { err.textContent = "Write a sentence, or tap a quick start."; err.hidden = false; $("#say").focus(); return; }
  err.hidden = true; btn.disabled = true; btn.textContent = "Reading…";
  try {
    const p = await understand(text);
    S.text = text; S.parsed = p; S.how = p.how || "rules"; S.voted = false; S.shared = false;
    $("#sayForm").hidden = true; $("#checkStep").hidden = false;
    renderCheck(); renderResult(true);
  } catch (e) { err.textContent = e.message; err.hidden = false; }
  finally { btn.disabled = false; btn.textContent = "Check my runway"; }
}
function reset() {
  S.parsed = null; S.text = ""; $("#say").value = ""; $("#sayForm").hidden = false; $("#checkStep").hidden = true; $("#result").hidden = true;
  $("#sharedBanner").innerHTML = ""; history.replaceState(null, "", location.pathname + location.search); $("#say").focus();
}

/* ---------- step 2: what we understood ---------- */
const STATUS_CHOICES = [["", "Choose"], ...ALL_STATUSES.map(s => [s, s]), ["__clear", "I'll never need sponsorship"], ["__unsure", "I'm not sure"]];
function setStatus(v) {
  const p = S.parsed;
  if (v === "__clear") { p.choice = "clear"; p.status = ""; }
  else if (v === "__unsure") { p.choice = "unsure"; p.status = ""; }
  else { p.status = v; p.choice = !v ? "" : PERMITS.includes(v) ? "permit" : "needs"; }
}
function renderCheck() {
  const p = S.parsed, q = nextQuestion(p);
  const statusVal = p.choice === "clear" ? "__clear" : p.choice === "unsure" ? "__unsure" : p.status;
  const rows = [[`Status`, `<select data-edit="status" aria-label="Status">${STATUS_CHOICES.map(([v, l]) => `<option value="${esc(v)}" ${v === statusVal ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`]];
  const usesUntil = (p.choice === "permit" && p.status !== "Green card pending (work permit)") || p.status === "H-1B";
  if (usesUntil) rows.push([p.status === "H-1B" ? "Current status valid until" : "Work permit ends", `<input type="date" data-edit="until" value="${esc(p.until)}" aria-label="End date">`]);
  if (p.status === "H-1B") {
    rows.push(["First H-1B started", `<input type="date" data-edit="firstH1b" value="${esc(p.firstH1b)}" aria-label="First H-1B start">`]);
    rows.push(["Approved I-140", `<select data-edit="i140" aria-label="Approved I-140">${[["", "Choose"], ["yes", "Yes"], ["no", "No"], ["unknown", "I don't know"]].map(([v, l]) => `<option value="${v}" ${p.i140 === v ? "selected" : ""}>${l}</option>`).join("")}</select>`]);
  }
  if (p.choice !== "clear") rows.push(["Where you are now", `<select data-edit="location" aria-label="Where you are now"><option value="in_us" ${p.location !== "outside_us" ? "selected" : ""}>In the U.S.</option><option value="outside_us" ${p.location === "outside_us" ? "selected" : ""}>Outside the U.S.</option></select>`]);
  $("#understood").innerHTML = rows.map(([k, v]) => `<div class="u-row"><span>${esc(k)}</span>${v}</div>`).join("");
  const ev = Object.entries(p.evidence || {});
  $("#workSum").textContent = `${S.how === "ai" ? "Read by Yarrow AI" : "Read by Yarrow's rules"} from your words${ev.length ? `: ${ev.length} detail${ev.length > 1 ? "s" : ""} found` : ""}`;
  $("#workQuote").textContent = S.text || "Opened from a shared link.";
  $("#workList").innerHTML = ev.map(([k, v]) => `<li>${esc({ status: "Status", until: "End date", firstH1b: "First H-1B", i140: "I-140", location: "Location" }[k] || k)}: "${esc(v)}"</li>`).join("");
  $("#work").hidden = !S.text;
  $("#clarify").innerHTML = q ? `<div class="clarify"><label for="qIn">${esc(q.label)}</label>${
    q.type === "date" ? `<input type="date" id="qIn"><div class="row-actions"><button class="btn" type="button" id="qGo">Save</button></div>` :
    q.type === "yesno" ? `<div class="chips"><button type="button" data-ans="yes">Yes</button><button type="button" data-ans="no">No</button><button type="button" data-ans="unknown">I don't know</button></div>` :
    q.type === "tn" ? `<div class="chips"><button type="button" data-ans="TN (Canada)">TN for Canadian professionals</button><button type="button" data-ans="TN (Mexico)">TN for Mexican professionals</button></div>` :
    `<select id="qIn">${STATUS_CHOICES.filter(([v]) => v !== "__unsure").map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</select><div class="row-actions"><button class="btn" type="button" id="qGo">Save</button></div>`}</div>` : "";
  $$("[data-edit]").forEach(el => el.addEventListener("change", () => {
    const k = el.dataset.edit;
    if (k === "status") setStatus(el.value); else S.parsed[k] = el.value;
    renderCheck(); renderResult();
  }));
  $$("[data-ans]").forEach(b => b.addEventListener("click", () => { const qq = nextQuestion(S.parsed); if (qq.key === "status") setStatus(b.dataset.ans); else S.parsed[qq.key] = b.dataset.ans; renderCheck(); renderResult(true); }));
  const qg = $("#qGo"); if (qg) qg.addEventListener("click", () => {
    const qq = nextQuestion(S.parsed), v = $("#qIn").value; if (!v) { $("#qIn").focus(); return; }
    if (qq.type === "status") setStatus(v); else S.parsed[qq.key] = v;
    renderCheck(); renderResult(true);
  });
}

/* ---------- step 3: the runway ---------- */
function startDefault() { return iso(addDays(todayUTC(), 45)); }
const DATE_LABEL = l => /^Start/.test(l) ? "Planned start of a new job" : ({ "EAD ends": "Your work permit (EAD) ends", "I-94 ends": "Your current status ends (I-94)", "6-year limit": "6-year H-1B limit (before adding back time abroad)", "Lottery": "H-1B lottery registration (March)", "H-1B start": "Earliest start for a new lottery H-1B", "Renew from": "You can file your EAD renewal from", "Enter on TN": "Enter the U.S. on TN (about a week before starting)" }[l] || l);
function renderResult(scroll) {
  const p = S.parsed, box = $("#result"), card = $("#resultCard");
  if (!p || nextQuestion(p) || p.choice === "unsure") { box.hidden = true; return; }
  if (!S.start) S.start = startDefault();
  const { analysis: a, reqs } = runwayFor(p, S.start);
  const clear = p.choice === "clear" || a.status === "No filing needed";
  const tone = clear ? "info" : a.risk === "bad" ? "bad" : a.risk === "ok" ? "ok" : "warn";
  const toneLabel = { info: "No sponsorship needed", ok: "Clear runway", warn: "Plan ahead", bad: "Timing risk" }[tone];
  const watch = a.flags.filter(f => f.sev === "high" || f.sev === "medium" || f.sev === "policy");
  const dates = a.markers.filter(m => m.kind !== "today").sort((x, y) => x.date - y.date);
  card.innerHTML = `
    <span class="pill ${tone}">${esc(toneLabel)}</span>
    <h2 class="verdict">${esc(a.verdict)}</h2>
    ${a.detail ? `<p class="verdict-sub">${esc(a.detail)}</p>` : ""}
    ${clear ? `<p class="verdict-sub">There's no runway to track. When you start a new job, you'll fill in Form I-9 like everyone else.</p>` : `
    <label class="startline">If you started a new job on <input type="date" id="startIn" value="${esc(S.start)}" aria-label="Planned start date"></label>
    <div class="sec"><h2>When you can work</h2><div class="ribbon-wrap">${ribbonSVG(a)}</div>
      <div class="legend"><span><i class="lg-ok"></i>Authorized</span><span><i class="lg-warn"></i>Depends on an approval</span><span><i class="lg-bad"></i>Gap or limit</span><span><i class="lg-not"></i>Not yet</span></div></div>
    ${dates.length ? `<div class="sec"><h2>Dates that matter</h2><ul class="dates">${dates.map(m => `<li><b>${esc(fmt(m.date))}</b><span>${esc(DATE_LABEL(m.label))}</span></li>`).join("")}</ul></div>` : ""}
    ${reqs.length ? `<div class="sec"><h2>What a new employer would need to do</h2><div class="takes">${reqs.map(r => `<div class="take"><div class="tp"><b>${esc(r.title)}</b><span class="d">${esc(r.text)}</span></div><div><small>Typical time</small><span class="v">${esc(COST_TIME[r.key].time)}</span></div><div><small>Typical cost to the employer</small><span class="v">${esc(COST_TIME[r.key].cost)}</span></div></div>`).join("")}</div>
      <p class="muted small" style="margin-top:8px">Typical ranges, paid by the employer. Useful when a recruiter asks "what would sponsoring you involve?"</p></div>` : ""}
    ${watch.length ? `<div class="sec"><h2>Watch out for</h2><ul class="watch">${watch.map(f => `<li><span class="sev ${f.sev}">${{ high: "High", medium: "Check", policy: "Policy" }[f.sev]}</span><b>${esc(f.title)}</b><p>${esc(f.text)}</p></li>`).join("")}</ul></div>` : ""}
    ${a.paths.length ? `<div class="sec"><h2>Your options</h2><div class="paths">${a.paths.map(x => `<div class="p"><b>${esc(x.name)}</b>${x.best ? ` <span class="pill ok">Most likely</span>` : ""}<p>${esc(x.text)}</p></div>`).join("")}</div></div>` : ""}
    ${a.steps.length ? `<div class="sec"><h2>What you can do next</h2><ol class="steps">${a.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}`}
    <div class="actions">
      ${clear ? "" : `<button class="btn primary" type="button" id="copySum">Copy a summary for a recruiter</button><button class="btn" type="button" id="copyLink">Copy share link</button>`}
      <button class="btn quiet" type="button" id="restart">Check another situation</button>
    </div>
    <div class="feedback" id="fb">${S.voted ? "Thanks for the feedback." : `Was this right? <button class="btn sm" type="button" data-vote="right">Yes</button><button class="btn sm" type="button" data-vote="wrong">Not quite</button>`}</div>
    <p class="disclaim">Not legal advice. Immigration cases depend on details; confirm decisions with an immigration attorney. ${esc(RULES_VERSION)}.</p>
    <details class="sources"><summary>Sources and assumptions</summary><ul>${SOURCES.map(([t, d]) => `<li><b>${esc(t)}:</b> ${esc(d)}</li>`).join("")}</ul></details>`;
  box.hidden = false;
  const si = $("#startIn"); if (si) si.addEventListener("change", () => { if (parseISO(si.value)) { S.start = si.value; renderResult(); } });
  const cs = $("#copySum"); if (cs) cs.addEventListener("click", () => copy(summaryText(a, reqs), "Summary copied"));
  const cl = $("#copyLink"); if (cl) cl.addEventListener("click", () => copy(shareUrl(), "Link copied"));
  $("#restart").addEventListener("click", () => { reset(); window.scrollTo({ top: 0, behavior: "smooth" }); });
  $$("[data-vote]").forEach(b => b.addEventListener("click", () => vote(b.dataset.vote)));
  if (scroll) box.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}
function summaryText(a, reqs) {
  const p = S.parsed, L = ["My U.S. work authorization (checked with Yarrow Runway):"];
  L.push(`- Status: ${p.status}${p.until ? `, valid until ${fmt(parseISO(p.until))}` : ""}`);
  if (p.firstH1b) L.push(`- First H-1B started: ${fmt(parseISO(p.firstH1b))}${p.i140 === "yes" ? "; I-140 approved" : ""}`);
  L.push(`- If I started on ${fmt(parseISO(S.start))}: ${a.verdict}`);
  const SHORT = { h1b_transfer: "2 to 6 weeks", h1b_new: "registration in March, start Oct 1 if selected", stem_opt: "same week, no filing fee", opt: "nothing to file", tn: "1 to 2 weeks", e3: "3 to 6 weeks", o1: "4 to 10 weeks", dep_ead: "nothing to file", aos_ead: "nothing to file", green_card: "1 to 3+ years" };
  if (reqs.length) L.push(`- An employer would need to: ${reqs.map(r => `${r.title.replace(/^Register you/, "register me").replace(/^./, c => c.toLowerCase())} (${SHORT[r.key] || COST_TIME[r.key].time})`).join("; ")}`);
  L.push(`Details: ${shareUrl()}`, "Not legal advice.");
  return L.join("\n");
}
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { window.prompt("Copy this:", text); }
}
async function vote(v) {
  S.voted = true; $("#fb").textContent = "Thanks for the feedback.";
  try { await fetch("api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ verdict: v, status: S.parsed.status || S.parsed.choice, how: S.how }) }); } catch {}
}

/* ---------- share links: details live in the link (#r=...), never on our server ---------- */
const b64 = s => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = s => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
function shareUrl() {
  const p = S.parsed, data = { c: p.choice, s: p.status, u: p.until, f: p.firstH1b, i: p.i140, l: p.location === "outside_us" ? "o" : "", st: S.start };
  return `${location.origin}${location.pathname}#r=${b64(JSON.stringify(data))}`;
}
function fromHash() {
  const m = location.hash.match(/^#r=([A-Za-z0-9_-]{4,600})$/); if (!m) return false;
  try {
    const d = JSON.parse(unb64(m[1])), okD = v => (typeof v === "string" && parseISO(v)) ? v : "";
    const status = ALL_STATUSES.includes(d.s) ? d.s : "";
    const choice = ["clear", "needs", "permit"].includes(d.c) ? d.c : "";
    if (!choice) return false;
    S.parsed = { choice, status, until: okD(d.u), firstH1b: okD(d.f), i140: ["yes", "no", "unknown"].includes(d.i) ? d.i : "", location: d.l === "o" ? "outside_us" : "in_us", evidence: {} };
    S.start = okD(d.st) || ""; S.text = ""; S.how = "link"; S.shared = true;
    $("#sayForm").hidden = true; $("#checkStep").hidden = false;
    $("#sharedBanner").innerHTML = `<div class="shared-banner"><span><b>Someone shared their visa runway with you.</b> Recruiting? Yarrow does this for every applicant.</span><a class="btn sm" href="teams.html?ref=share">See Yarrow for teams</a></div>`;
    renderCheck(); renderResult(); return true;
  } catch { return false; }
}
fromHash();
window.addEventListener("hashchange", () => { if (!fromHash()) reset(); });

/* ---------- timeline drawing (from Yarrow v3) ---------- */
function ribbonSVG(r) {
  const W = 640, H = 120, pL = 6, pR = 6, bY = 46, bH = 22, t0 = +r.today, t1 = +r.horizonEnd;
  const x = d => pL + (Math.min(Math.max(+d, t0), t1) - t0) / (t1 - t0) * (W - pL - pR);
  const col = { ok: "var(--ok)", warn: "var(--warn)", bad: "var(--risk)", unknown: "var(--line-2)" };
  const segs = r.segments.filter(s => +s.to > +s.from).map(s => `<rect x="${x(s.from).toFixed(1)}" y="${bY}" width="${Math.max(x(s.to) - x(s.from), 1).toFixed(1)}" height="${bH}" ${s.kind === "bad" ? 'fill="url(#hatch3)"' : `fill="${col[s.kind]}"`} opacity="${s.kind === "warn" ? .55 : 1}"><title>${esc(s.label)}</title></rect>`).join("");
  let ticks = ""; for (let y = new Date(t0).getUTCFullYear() + 1; y <= new Date(t1).getUTCFullYear(); y++) { const xx = x(Date.UTC(y, 0, 1)); ticks += `<line x1="${xx}" x2="${xx}" y1="${bY - 3}" y2="${bY + bH + 3}" stroke="var(--surface)" stroke-width="2"/><text x="${xx + 4}" y="${bY + bH + 16}" font-size="12" fill="var(--ink-3)">${y}</text>`; }
  const merged = []; r.markers.slice().sort((p, q) => p.date - q.date).forEach(m => { const s = merged.find(z => Math.abs(+z.date - +m.date) < 3 * 864e5); if (s && !["start", "today"].includes(s.kind) && !["start", "today"].includes(m.kind)) s.label += ", " + m.label.toLowerCase().replace(/^i-94/, "I-94"); else merged.push({ ...m }); });
  const placed = []; let marks = "";
  merged.forEach(m => { const xx = x(m.date); const free = k => !placed.some(p => p.row === k && Math.abs(p.x - xx) < 80); const row = free(0) ? 0 : free(1) ? 1 : free(2) ? 2 : 3; placed.push({ x: xx, row });
    const ty = [14, 30, bY + bH + 32, bY + bH + 48][row], top = row >= 2 ? bY + bH : ty + 4, bot = row >= 2 ? ty - 12 : bY, anchor = xx < 40 ? "start" : xx > W - 40 ? "end" : "middle";
    const strong = m.kind === "start" || m.kind === "today", cl = m.kind === "start" ? "var(--brand)" : (m.kind === "end" || m.kind === "limit") ? "var(--ink)" : "var(--ink-2)";
    marks += `<line x1="${xx}" x2="${xx}" y1="${top}" y2="${bot}" stroke="${cl}" stroke-width="${strong ? 1.8 : 1}" ${m.kind === "event" ? 'stroke-dasharray="3 2"' : ""}/><text x="${xx}" y="${ty}" text-anchor="${anchor}" font-size="12" font-weight="${strong ? 800 : 600}" fill="${cl}">${esc(m.label)}</text>`;
    if (m.kind === "start") marks += `<line x1="${xx}" x2="${xx}" y1="${bY - 2}" y2="${bY + bH + 2}" stroke="var(--brand)" stroke-width="3"/>`; });
  return `<svg class="ribbon" viewBox="0 0 ${W} ${H}" role="img" aria-label="Work authorization timeline"><defs><pattern id="hatch3" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--risk-soft)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--risk)" stroke-width="3"/></pattern></defs><rect x="${pL}" y="${bY}" width="${W - pL - pR}" height="${bH}" rx="5" fill="var(--sunk)" stroke="var(--line)"/>${segs}${ticks}${marks}</svg>`;
}
