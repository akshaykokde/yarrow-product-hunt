/* Yarrow waitlist -> Google Sheet. Paste into Extensions > Apps Script of a new Google Sheet.
   1. Change SECRET below to any long random text. Use the same text as WAITLIST_SHEET_SECRET on Render.
   2. Deploy > New deployment > type "Web app": Execute as "Me", Who has access "Anyone". Copy the Web app URL.
   3. On Render set WAITLIST_SHEET_URL to that URL. */
const SECRET = "CHANGE-ME-to-a-long-random-text";
const SHEET_NAME = "Waitlist";
const COLS = ["created_at", "email", "name", "company", "role", "company_size", "intl_hires", "ats", "note", "source"];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents || "{}");
    if (!SECRET || SECRET.indexOf("CHANGE-ME") === 0 || d.secret !== SECRET) return out({ ok: false, error: "forbidden" });
    const email = String(d.email || "").trim().toLowerCase();
    if (!email) return out({ ok: false, error: "email required" });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    if (sh.getLastRow() === 0) { sh.appendRow(COLS); sh.setFrozenRows(1); }
    const n = sh.getLastRow() - 1;
    const emails = n > 0 ? sh.getRange(2, 2, n, 1).getValues().map(r => String(r[0]).toLowerCase()) : [];
    const i = emails.indexOf(email);
    if (i >= 0) return out({ ok: true, already: true, position: i + 1 });
    const safe = v => { const s = String(v == null ? "" : v).slice(0, 500); return /^[=+\-@]/.test(s) ? "'" + s : s; };
    sh.appendRow([new Date(), email, d.name, d.company, d.role, d.size, d.hires, d.ats, d.note, d.source].map((v, k) => k === 0 ? v : safe(v)));
    return out({ ok: true, position: n + 1 });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
