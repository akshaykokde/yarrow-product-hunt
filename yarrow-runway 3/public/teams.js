/* Yarrow: hiring-team waitlist page */
import { yarrowMark } from "./engine.js";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
document.querySelectorAll("[data-mark]").forEach(el => { el.innerHTML = yarrowMark(+el.dataset.mark); el.style.display = "inline-flex"; });
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), 2600); }

/* where people came from: ?ref=, ?utm_source=, or the referring site (e.g. producthunt.com) */
const qs = new URLSearchParams(location.search);
let source = qs.get("ref") || qs.get("utm_source") || "";
if (!source && document.referrer) { try { const h = new URL(document.referrer).hostname; if (h !== location.hostname) source = h.replace(/^www\./, ""); } catch {} }

fetch("api/waitlist/count").then(r => r.ok ? r.json() : null).then(j => {
  if (j && j.count >= 10) $("#countLine").textContent = `Join ${j.count.toLocaleString("en-US")} hiring teams already on the list. Early teams get free setup.`;
}).catch(() => {});

const form = $("#wl"), err = $("#wlErr"), btn = $("#wlBtn");
function fail(msg, field) {
  err.textContent = msg; err.hidden = false;
  form.querySelectorAll(".invalid").forEach(el => el.classList.remove("invalid"));
  if (field) { const el = $("#" + field); if (el) { el.classList.add("invalid"); el.focus(); } }
}
form.addEventListener("submit", async e => {
  e.preventDefault(); err.hidden = true;
  const v = id => $("#" + id).value.trim();
  const email = v("email");
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return fail("Enter a valid work email.", "email");
  if (!$("#consent").checked) return fail("Please tick the box so we can email you about early access.", "consent");
  btn.disabled = true; btn.textContent = "Joining…";
  const body = { email, name: v("name"), company: v("company"), role: v("role"), size: v("size"), hires: v("hires"), ats: v("ats"), note: v("note"), website: v("website"), consent: true, source };
  try {
    const r = await fetch("api/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong. Try again."), { field: j.field, user: true });
    showDone(j.position, j.already, email);
  } catch (e2) {
    if (e2.user) fail(e2.message, e2.field);
    else fail("This copy of the page isn't connected to the Yarrow server, so your sign-up wasn't saved. (Preview only.)");
  } finally { btn.disabled = false; btn.textContent = "Join the waitlist"; }
});
function showDone(pos, already, email) {
  form.hidden = true;
  const link = `${location.origin}${location.pathname}?ref=colleague`;
  $("#wlDone").innerHTML = `
    <div class="mark"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
    <h2>${already ? "You're already on the list" : "You're on the list"}</h2>
    ${pos ? `<p class="muted" style="margin-top:6px">Your place</p><p class="pos">#${esc(pos)}</p>` : ""}
    <p style="margin-top:8px">We'll email <b>${esc(email)}</b> when Yarrow opens for hiring teams.</p>
    <div class="row-actions" style="justify-content:center"><button class="btn" type="button" id="share">Copy link for a colleague</button><a class="btn quiet" href="./">Try the free runway checker</a></div>`;
  $("#wlDone").hidden = false;
  $("#share").addEventListener("click", async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { window.prompt("Copy this link:", link); } });
}
