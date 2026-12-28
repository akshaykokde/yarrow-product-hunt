const f = document.getElementById("f"), err = document.getElementById("err");
fetch("api/waitlist/count").then(r => r.json()).then(j => { document.getElementById("count").textContent = `${j.count} sign-up${j.count === 1 ? "" : "s"} so far.`; }).catch(() => {});
f.addEventListener("submit", async e => {
  e.preventDefault(); err.hidden = true;
  const tok = document.getElementById("tok").value.trim();
  const r = await fetch("api/admin/waitlist.csv", { headers: { authorization: `Bearer ${tok}` } }).catch(() => null);
  if (!r || !r.ok) { err.textContent = "That token didn't work. Copy it again from Render > Environment."; err.hidden = false; return; }
  const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
  a.href = url; a.download = `waitlist-${new Date().toLocaleDateString("en-CA")}.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
});
