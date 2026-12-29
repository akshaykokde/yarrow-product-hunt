/* Where waitlist sign-ups are saved. Picked automatically from environment variables:
     SUPABASE_URL + SUPABASE_SECRET_KEY  -> Supabase (run supabase/schema.sql once)
     WAITLIST_SHEET_URL (+ _SECRET)      -> Google Sheet (apps-script/Code.gs)
     neither                             -> SQLite file in DATA_DIR (needs a persistent disk)
   Each store returns { already, position } or throws. */

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const SHEET_URL = process.env.WAITLIST_SHEET_URL || "";
const SHEET_SECRET = process.env.WAITLIST_SHEET_SECRET || "";

export const storeName = SB_URL && SB_KEY ? "supabase" : SHEET_URL ? "google-sheet" : "sqlite";

function sbHeaders() {
  const h = { "content-type": "application/json", apikey: SB_KEY };
  if (SB_KEY.startsWith("eyJ")) h.authorization = `Bearer ${SB_KEY}`; // legacy service_role JWT
  return h;
}
async function sbRpc(fn, body) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: sbHeaders(), body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`supabase ${fn} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export function makeStore(q) {
  if (storeName === "supabase") return {
    async save(e) {
      const out = await sbRpc("join_waitlist", { p_email: e.email, p_name: e.name, p_company: e.company, p_role: e.role, p_size: e.size, p_hires: e.hires, p_ats: e.ats, p_note: e.note, p_source: e.source });
      if (!out || !out.ok) throw new Error("supabase: unexpected answer");
      return { already: !!out.already, position: Number(out.position) || null };
    },
    async count() { const n = await sbRpc("waitlist_count", {}); return Number(n) || 0; }
  };
  if (storeName === "google-sheet") return {
    async save(e) {
      const r = await fetch(SHEET_URL, { method: "POST", redirect: "follow", signal: AbortSignal.timeout(15000),
        headers: { "content-type": "text/plain;charset=utf-8" }, body: JSON.stringify({ ...e, secret: SHEET_SECRET }) });
      const out = await r.json();
      if (!out || !out.ok) throw new Error(out && out.error || `sheet ${r.status}`);
      return { already: !!out.already, position: out.position || null };
    },
    async count() { return 0; } // the sheet is the source of truth; the public counter stays hidden
  };
  return {
    async save(e) {
      const existing = q.findByEmail.get(e.email);
      if (existing) return { already: true, position: q.position.get(existing.id).n };
      const r = q.insert.run(e.email, e.name, e.company, e.role, e.size, e.hires, e.ats, e.note, e.source);
      return { already: false, position: q.position.get(Number(r.lastInsertRowid)).n };
    },
    async count() { return q.count.get().n; }
  };
}
