/* Yarrow Runway engine: rules + plain-language parser.
   Shared by the browser (public/app.js) and the server (server.js).
   Not legal advice. Review the dated policy assumptions before every release. */
function yarrowMark(size, opts = {}) {
  const s = size || 28;
  const petal = opts.mono ? "currentColor" : "var(--cerise)";
  const stem = opts.mono ? "currentColor" : "var(--stem)";
  const eye = opts.mono ? "var(--surface)" : "var(--gold)";
  const small = s <= 20;
  const fl = small ? [[11,14],[20,10.5],[29,14]] : [[8.5,15.5],[13.5,11],[20,9.5],[26.5,11],[31.5,15.5],[16.5,15.2],[23.5,15.2]];
  const stems = fl.map(([x,y]) => `<path d="M20 36 Q ${(20+x)/2} ${(36+y)/2+4} ${x} ${y+2.6}" fill="none" stroke="${stem}" stroke-width="${small ? 2.6 : 1.35}" stroke-linecap="round"/>`).join("");
  const flowers = fl.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="${small ? 5.6 : 3.5}" fill="${petal}"/><circle cx="${x}" cy="${y}" r="${small ? 1.9 : 1.15}" fill="${eye}"/>`).join("");
  const leaf = `<path d="M20 31 C16 29.5 13 27 11 24 M13.8 27.4 l-2.3 .3 M15.6 28.8 l-1.6 1.4 M12.3 25.9 l-1.9 -.6" fill="none" stroke="${stem}" stroke-width="1.2" stroke-linecap="round"/>`;
  return `<svg width="${s}" height="${s}" viewBox="0 0 40 40" aria-hidden="true" ${opts.cls ? `class="${opts.cls}"` : ""}>${stems}${small ? "" : leaf}${flowers}</svg>`;
}

const STATUS_OPTIONS = {
  needs: ["H-1B", "TN (Canada)", "TN (Mexico)", "E-3 (Australia)", "H-1B1 (Chile or Singapore)", "O-1", "None yet (I'm outside the U.S.)"],
  permit: ["F-1 OPT", "F-1 STEM OPT", "H-4 EAD", "Green card pending (work permit)", "Other EAD"]
};

const COST_TIME = {
  h1b_transfer: { time: "2 to 6 weeks; they can usually start once it's filed", cost: "About $4k to $9k in attorney and government fees" },
  h1b_new: { time: "Register in March; work starts Oct 1 at the earliest, only if selected", cost: "About $5k to $10k if selected, plus the registration fee" },
  stem_opt: { time: "Same week: E-Verify check and a signed Form I-983", cost: "No filing fee; a few hours of HR time" },
  opt: { time: "Nothing to file", cost: "$0" },
  tn: { time: "1 to 2 weeks to prepare; decided at the border or a consulate", cost: "About $1.5k to $4k" },
  e3: { time: "3 to 6 weeks", cost: "About $3k to $6k" },
  o1: { time: "4 to 10 weeks", cost: "About $8k to $15k" },
  dep_ead: { time: "Nothing to file", cost: "$0" },
  aos_ead: { time: "Only if asked to confirm the offer", cost: "$0 to $1k" },
  green_card: { time: "1 to 3+ years across several steps", cost: "About $10k to $20k+" }
};

const SOURCES = [
  ["$100,000 H-1B proclamation fee", "Applies to certain new petitions for people outside the U.S. A federal court struck it down in June 2026 and an appeals court refused to revive it while the appeal continues. This could change."],
  ["Wage-weighted H-1B lottery", "Applies from the FY 2027 cap season (Berardi Immigration Law)."],
  ["H-1B selection odds", "About 35% selected in FY 2026 (Alma, citing USCIS data)."],
  ["Cap-gap", "Extended to April 1 for eligible F-1 students (rule effective Jan 17, 2025)."],
  ["EAD renewals", "Automatic extensions were limited by recent rule changes; confirm with an immigration attorney."],
  ["Screening questions", "Framed around sponsorship needs, following U.S. Justice Department technical assistance on avoiding citizenship-status discrimination."]
];


/* =====================================================================
   Yarrow demo – rules engine (deterministic, explainable)
   AI reads documents; these rules decide. Every flag carries its "why".
   ===================================================================== */

const RULES_VERSION = "Yarrow rules 1.1, immigration policy as of Dec 28, 2026";

function parseISO(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return isNaN(dt) ? null : dt;
}
function iso(d) { return d.toISOString().slice(0, 10); }
function addDays(d, n) { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; }
function addYears(d, n) { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() + n); return x; }
function daysBetween(a, b) { return Math.round((b - a) / 86400000); }
function fmt(d) {
  if (!d) return "unknown";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function todayUTC() { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); }
function monthsText(days) {
  const m = Math.round(days / 30.4);
  if (Math.abs(days) < 45) return `${days} days`;
  return `about ${m} months`;
}

/* The next H-1B registration (March) and the matching Oct 1 start. */
function nextLottery(today) {
  const y = today.getUTCMonth() >= 2 ? today.getUTCFullYear() + 1 : today.getUTCFullYear();
  return {
    registration: new Date(Date.UTC(y, 2, 1)),
    results: new Date(Date.UTC(y, 2, 31)),
    filingOpens: new Date(Date.UTC(y, 3, 1)),
    start: new Date(Date.UTC(y, 9, 1)),
    capGapEnd: new Date(Date.UTC(y + 1, 3, 1)),
    fy: y + 1
  };
}

const RELATED_FIELDS = /(computer|software|information|electrical|electronic|engineering|math|statistic|data|physics)/i;

function v(facts, key) { return facts[key] ? String(facts[key].value || "").trim() : ""; }

function analyze(facts, job, todayOverride) {
  const today = todayOverride || todayUTC();
  const start = parseISO(job.start) || addDays(today, 60);
  const status = v(facts, "current_status");
  const out = {
    status, today, start,
    authNow: null, authUntil: null, canStart: null,
    sponsorship: "unknown", risk: "warn", verdict: "", detail: "",
    paths: [], flags: [], segments: [], markers: [], steps: [], questions: [],
    horizonEnd: addDays(today, 600)
  };
  const flag = (sev, title, text, why) => out.flags.push({ sev, title, text, why });
  out.markers.push({ date: today, label: "Today", kind: "today" });
  out.markers.push({ date: start, label: "Start " + fmt(start).replace(/, \d{4}$/, ""), kind: "start" });

  const statusUntil = parseISO(v(facts, "status_until"));
  const petitionUntil = parseISO(v(facts, "petition_until"));
  const eadUntil = parseISO(v(facts, "ead_until"));
  const firstH1b = parseISO(v(facts, "first_h1b_start"));
  const i140 = v(facts, "i140_approved").toLowerCase();
  const country = v(facts, "country_of_citizenship").toLowerCase();
  const location = v(facts, "location");
  const field = v(facts, "degree_field");
  const years = parseInt(v(facts, "degree_years"), 10);
  const degree = v(facts, "highest_degree").toLowerCase();
  const lot = nextLottery(today);

  /* ---------- shared checks used by H-1B paths ---------- */
  function degreeChecks(context) {
    if (field && !RELATED_FIELDS.test(field)) {
      flag("medium", "Degree field may not match the role",
        `An H-1B needs a degree in a field related to the job. "${field}" may need an expert opinion letter.`,
        `Rule: specialty occupation. Fact: degree field "${field}"; role ${job.title}.`);
    }
    if (degree.includes("bachelor") && years === 3) {
      flag("medium", "Three-year bachelor's degree",
        "A 3-year foreign bachelor's may not count as a U.S. bachelor's on its own. A credential evaluation is usually needed.",
        `Rule: degree equivalency. Fact: degree length ${years} years.`);
    }
  }
  function lotteryPath(best, why) {
    out.paths.push({
      name: "H-1B through the lottery", best: !!best, tag: "Cap-subject",
      text: why || `Register in March ${lot.registration.getUTCFullYear()}. If selected, work can start Oct 1, ${lot.start.getUTCFullYear()} at the earliest.`,
      notes: ["Selection is not guaranteed. Wage-weighted selection now favors higher wage levels.",
              "About 35% of registrants were selected in FY 2026."]
    });
  }

  /* ---------- by current status ---------- */
  if (status === "U.S. citizen" || status === "Permanent resident" || status === "No filing needed") {
    out.sponsorship = "no"; out.risk = "ok"; out.authNow = true; out.canStart = true;
    out.verdict = "You don't need sponsorship.";
    out.detail = "You'll complete Form I-9 when you start a new job, like every new hire.";
    out.segments.push({ from: today, to: out.horizonEnd, kind: "ok", label: "Authorized" });
    out.steps.push("Complete Form I-9 within 3 business days of the start date, as for every hire.");
  }
  else if (status === "H-1B") {
    const until = statusUntil || petitionUntil;
    out.authNow = !!until && until >= today;
    out.authUntil = until;
    out.sponsorship = "now";
    out.canStart = out.authNow;
    if (statusUntil && petitionUntil && iso(statusUntil) !== iso(petitionUntil)) {
      const earlier = statusUntil < petitionUntil;
      flag(earlier ? "medium" : "info", "I-94 and approval notice dates differ",
        `Status follows the I-94 (${fmt(statusUntil)}), not the approval notice (${fmt(petitionUntil)}).`,
        "Rule: status ends on the I-94 admit-until date. Facts: both dates from documents.");
    }
    out.paths.push({
      name: "H-1B change of employer (transfer)", best: true, tag: "No lottery",
      text: "Already counted under the H-1B cap, so no lottery. Under H-1B portability, work can usually start once the new employer's petition is filed, while status is maintained.",
      notes: ["Needs a certified Labor Condition Application (LCA) first.", "Premium processing is optional."]
    });
    out.markers.push({ date: until, label: "I-94 ends", kind: "end" });
    if (firstH1b) {
      const sixEnd = addDays(addYears(firstH1b, 6), -1);
      out.markers.push({ date: sixEnd, label: "6-year limit", kind: "limit" });
      const left = daysBetween(start, sixEnd);
      if (i140 === "yes") {
        flag("info", `6-year limit on ${fmt(sixEnd)} is covered by the approved I-140`,
          `The 6-year H-1B limit falls around ${fmt(sixEnd)} (before adding back time spent abroad). An approved I-140 usually allows extensions in 3-year steps beyond it.`,
          `Rule: AC21 §104(c). Facts: first H-1B ${fmt(firstH1b)}; I-140 approved.`);
        flag("info", "Green card continuity",
          "A new employer would start its own PERM and I-140. An approved I-140's priority date usually carries over to the new case.",
          "Rule: priority date retention. Fact: approved I-140.");
        out.segments.push({ from: today, to: until, kind: "ok", label: "Authorized" });
        out.segments.push({ from: until, to: out.horizonEnd, kind: "warn", label: "Extension via new petition" });
      } else if (left < 365) {
        flag("high", "Close to the 6-year H-1B limit",
          (left <= 0 ? `Your 6-year limit (${fmt(sixEnd)}) falls before that start date, and there's no approved I-140 on file. Time spent outside the U.S. may be added back; check with an attorney.` : `Only ${monthsText(left)} of H-1B time left after the start date, with no approved I-140 on file. Time spent outside the U.S. may be recaptured.`),
          `Rule: 6-year maximum. Facts: first H-1B ${fmt(firstH1b)}; I-140 ${i140 || "unknown"}.`);
        out.segments.push({ from: today, to: sixEnd < until ? sixEnd : until, kind: "ok", label: "Authorized" });
        out.segments.push({ from: sixEnd < until ? sixEnd : until, to: out.horizonEnd, kind: "bad", label: "Limit reached" });
      } else {
        out.segments.push({ from: today, to: until, kind: "ok", label: "Authorized" });
        out.segments.push({ from: until, to: out.horizonEnd, kind: "warn", label: "Extension via new petition" });
      }
    } else {
      flag("medium", "First H-1B start date unknown",
        "Needed to check the 6-year limit. Find the approval notice from your first H-1B; it sets your 6-year limit.",
        "Rule: 6-year maximum. Fact: missing.");
      out.segments.push({ from: today, to: until || out.horizonEnd, kind: "ok", label: "Authorized" });
      if (until) out.segments.push({ from: until, to: out.horizonEnd, kind: "warn", label: "Extension via new petition" });
    }
    if (location === "outside_us") {
      flag("policy", "You're outside the U.S.",
        "A $100,000 fee targets certain new H-1B petitions for people outside the U.S. Courts have blocked it since June 2026 while appeals continue; this could change.",
        "Policy watch, as of Oct 30, 2026.");
    }
    degreeChecks();
    out.steps.push("A new employer's attorney files the transfer (an LCA, then Form I-129). Ask early who handles it.");
    out.steps.push("Keep your last 2–3 pay stubs handy; they show you kept your status.");
    out.steps.push("Many people wait until the new petition is filed before giving notice. Confirm timing with the new employer's attorney.");
    if (i140 === "yes") out.steps.push("Ask a new employer early whether it will restart your green card (PERM and I-140). Your priority date usually carries over.");
    out.risk = out.flags.some(f => f.sev === "high") ? "bad" : "ok";
    out.verdict = out.risk === "bad" ? "You can transfer, but your 6-year H-1B limit is close." : "You can switch jobs with an H-1B transfer. No lottery needed.";
    out.detail = until ? `Current status runs to ${fmt(until)}. A new employer's petition can extend it.` : "";
  }
  else if (status === "F-1 OPT" || status === "F-1 STEM OPT") {
    const isStem = status === "F-1 STEM OPT" || /c0?3c/i.test(v(facts, "ead_category"));
    out.authUntil = eadUntil;
    out.authNow = !!eadUntil && eadUntil >= today;
    out.canStart = !!eadUntil && eadUntil >= start;
    out.sponsorship = "future";
    out.markers.push({ date: eadUntil, label: "EAD ends", kind: "end" });
    out.markers.push({ date: lot.registration, label: "Lottery", kind: "event" });
    out.markers.push({ date: lot.start, label: "H-1B start", kind: "event" });

    if (isStem) {
      flag("medium", "A new employer must use E-Verify",
        "A STEM OPT employer must use E-Verify and sign a new Form I-983 training plan, submitted to the school within 10 days of the start date.",
        "Rule: STEM OPT employer obligations. Fact: EAD category C03C.");
      flag("info", "STEM OPT cannot be extended again", "This is already the 24-month STEM extension.", "Fact: EAD category C03C.");
    } else {
      const stemDegree = RELATED_FIELDS.test(field);
      if (stemDegree) out.paths.push({ name: "24-month STEM OPT extension", best: false, tag: "Bridge",
        text: "Apply up to 90 days before the current OPT ends. Requires an E-Verify employer and a Form I-983.", notes: [] });
    }
    const gapCovered = eadUntil && eadUntil >= lot.filingOpens;
    if (!eadUntil) {
      flag("medium", "EAD end date unknown", "Add your EAD end date to see your runway.", "Fact: missing.");
    } else if (!out.canStart) {
      flag("high", "Work authorization ends before the start date",
        `The EAD ends ${fmt(eadUntil)}, before the planned start on ${fmt(start)}.`,
        `Rule: work only on a valid EAD. Facts: EAD ${fmt(eadUntil)}; start ${fmt(start)}.`);
    } else if (gapCovered) {
      flag("info", "Cap-gap can bridge to October",
        `If selected in March and the petition is filed while the EAD is valid, cap-gap can extend work authorization to Oct 1 (and up to Apr 1, ${lot.capGapEnd.getUTCFullYear()}).`,
        `Rule: cap-gap. Facts: EAD ${fmt(eadUntil)}; filing opens ${fmt(lot.filingOpens)}.`);
    } else {
      flag("high", `Work authorization likely ends ${fmt(eadUntil)}`,
        `That is before the H-1B filing window opens on ${fmt(lot.filingOpens)}. Cap-gap generally can't extend work authorization if the EAD has ended before filing. Expect a gap until Oct 1, ${lot.start.getUTCFullYear()}, and only if selected.`,
        `Rule: cap-gap needs a petition filed while authorized. Facts: EAD ${fmt(eadUntil)}; filing opens ${fmt(lot.filingOpens)}.`);
    }
    lotteryPath(true);
    out.paths.push({ name: "O-1A extraordinary ability", best: false, tag: "No lottery",
      text: v(facts, "o1_signals") ? `Possible signals: ${v(facts, "o1_signals")}. An attorney can assess the evidence.` :
        "Worth an attorney's look if you have strong evidence: awards, publications, judging, press coverage or top-of-market pay.",
      notes: [] });
    if (!country) out.paths.push({ name: "Nationality-based options (TN, E-3, H-1B1)", best: false, tag: "Attorney check",
      text: "Some visas depend on citizenship (TN for Canada and Mexico, E-3 for Australia, H-1B1 for Chile and Singapore). If one applies to you, mention it above.", notes: [] });
    degreeChecks();
    flag("policy", "Lottery odds are uncertain",
      "About 35% were selected in FY 2026. Wage-weighted selection now applies, so the offered wage level affects the odds.",
      "Policy watch, as of Oct 30, 2026.");
    if (eadUntil) {
      const okTo = eadUntil;
      out.segments.push({ from: today, to: okTo, kind: "ok", label: "Authorized (EAD)" });
      if (gapCovered) {
        out.segments.push({ from: okTo, to: lot.start, kind: "warn", label: "Cap-gap if selected" });
        out.segments.push({ from: lot.start, to: out.horizonEnd, kind: "warn", label: "H-1B if selected" });
      } else {
        out.segments.push({ from: okTo, to: lot.start, kind: "bad", label: "Gap: no work authorization" });
        out.segments.push({ from: lot.start, to: out.horizonEnd, kind: "warn", label: "H-1B if selected" });
      }
    }
    out.steps.push(`Ask employers early whether they'll register you in the March ${lot.registration.getUTCFullYear()} H-1B lottery.`);
    if (isStem) out.steps.push("Ask any new employer whether it uses E-Verify. STEM OPT requires it.");
    if (!gapCovered && eadUntil) out.steps.push("Plan for the likely gap: ask about other visas (like O-1) or roles that can start after Oct 1.");
    out.risk = out.flags.some(f => f.sev === "high") ? "bad" : "warn";
    out.verdict = !out.canStart ? "Your permit ends before that start date." :
      (gapCovered ? "You can start. You'll need an H-1B (lottery) to stay long term." : `You can start, but your work authorization likely ends ${fmt(eadUntil)}.`);
    out.detail = `Nothing needs filing for you to start. Long term, you'll need an H-1B (lottery) or another visa.`;
  }
  else if (status === "H-4 EAD") {
    out.authUntil = eadUntil;
    out.authNow = !!eadUntil && eadUntil >= today;
    out.canStart = !!eadUntil && eadUntil >= start;
    out.sponsorship = "future";
    out.markers.push({ date: eadUntil, label: "EAD ends", kind: "end" });
    if (statusUntil) out.markers.push({ date: statusUntil, label: "I-94 ends", kind: "limit" });
    if (!out.canStart && eadUntil) {
      flag("high", "EAD ends before the start date", `The EAD ends ${fmt(eadUntil)}.`, "Rule: work only on a valid EAD.");
    }
    if (eadUntil) {
      const renewFrom = addDays(eadUntil, -180);
      flag("medium", "Renewal timing matters",
        `A renewal can be filed up to 180 days before expiry (from ${fmt(renewFrom)}). Don't assume work can continue past ${fmt(eadUntil)} while a renewal is pending.`,
        "Rule: EAD renewal; automatic extensions were limited by recent rule changes. Attorney to confirm.");
      out.markers.push({ date: renewFrom, label: "Renew from", kind: "event" });
    }
    flag("medium", "Depends on the spouse's H-1B",
      "The H-4 EAD stays valid only while the spouse keeps H-1B status and their green card case (approved I-140) continues.",
      "Rule: H-4 EAD eligibility. Fact: spouse's case not provided.");
    out.paths.push({ name: "No sponsorship needed now (H-4 EAD)", best: true, tag: "Today",
      text: "Can work for any employer while the EAD is valid.", notes: [] });
    lotteryPath(false, "A future option if the EAD ever lapses. If never counted under the cap before, an own H-1B needs the lottery.");
    if (eadUntil) {
      out.segments.push({ from: today, to: eadUntil, kind: "ok", label: "Authorized (EAD)" });
      out.segments.push({ from: eadUntil, to: out.horizonEnd, kind: "warn", label: "Depends on renewal" });
    }
    out.steps.push("Calendar the EAD renewal window and remind the employee 6 months ahead.");
    out.risk = out.flags.some(f => f.sev === "high") ? "bad" : "warn";
    out.verdict = out.canStart ? "You can work for any employer while your EAD is valid." : "Your permit ends before that start date.";
    out.detail = eadUntil ? `Authorized through ${fmt(eadUntil)}. Continuity depends on renewal and the spouse's case.` : "";
  }
  else if (status === "Not in U.S. status" || status === "Other" || !status) {
    out.sponsorship = status ? "now" : "unknown";
    const isCA = /canad/.test(country), isMX = /mexic/.test(country);
    if (isCA || isMX) {
      out.paths.push({ name: "TN (USMCA professional)", best: true, tag: "No lottery",
        text: isCA ? "Canadians can usually apply at a port of entry or preclearance with an offer letter and degree. Granted for up to 3 years, renewable."
                   : "Mexican citizens apply for a TN visa at a U.S. consulate first. Granted for up to 3 years, renewable.",
        notes: ["The job must fit a listed profession. Software roles are often filed as Computer Systems Analyst or Engineer.",
                "The duties in the offer letter must match that profession."] });
      flag("medium", "Job must fit a TN profession",
        "TN works only if the role's actual duties fit a listed profession, with a matching degree. Attorney to draft the support letter.",
        `Rule: USMCA Appendix 1603.D.1. Facts: ${v(facts, "degree_field") || "degree"}; role ${job.title}.`);
      flag("info", "TN is not dual-intent",
        "Starting a green card process while on TN needs careful timing. Talk to an immigration attorney if a green card is likely.",
        "Rule: TN requires temporary intent.");
      const ready = addDays(start, 0);
      out.authLabel = "Up to 3 years";
      out.markers.push({ date: addDays(start, -7), label: "Enter on TN", kind: "event" });
      out.segments.push({ from: today, to: ready, kind: "unknown", label: "Not yet authorized" });
      out.segments.push({ from: ready, to: out.horizonEnd, kind: "ok", label: "TN (if approved)" });
      out.canStart = true; out.risk = "warn";
      out.verdict = "A TN is likely your route. No lottery needed.";
      out.detail = "Approval happens at the border or consulate, so plan travel a week or two before the start date.";
      out.steps.push("The employer's attorney writes a TN support letter matched to your job duties.");
      out.steps.push("Plan your entry date and move around the start date.");
    } else if (/austral/.test(country)) {
      out.paths.push({ name: "E-3 (Australian professional)", best: true, tag: "Own cap", text: "Separate annual cap that is rarely reached. Needs an LCA and a consular visa.", notes: [] });
      out.authLabel = "Up to 2 years"; out.canStart = true; out.risk = "warn"; out.verdict = "An E-3 is likely your route."; out.detail = "";
      out.segments.push({ from: today, to: start, kind: "unknown", label: "Not yet authorized" });
      out.segments.push({ from: start, to: out.horizonEnd, kind: "ok", label: "E-3 (if approved)" });
    } else if (/chile|singapore/.test(country)) {
      out.paths.push({ name: "H-1B1 (Chile or Singapore)", best: true, tag: "Own cap", text: "Separate quota. Needs an LCA and a consular visa.", notes: [] });
      out.authLabel = "Up to 1 year"; out.canStart = true; out.risk = "warn"; out.verdict = "An H-1B1 is likely your route."; out.detail = "";
      out.segments.push({ from: today, to: start, kind: "unknown", label: "Not yet authorized" });
      out.segments.push({ from: start, to: out.horizonEnd, kind: "ok", label: "H-1B1 (if approved)" });
    } else {
      out.canStart = false; out.risk = "bad";
      out.verdict = status ? "You'd need a new visa before starting." : "We couldn't tell your status yet.";
      out.detail = status ? "An employer would need to sponsor a visa first." : "Add a little more about your status above.";
      out.markers.push({ date: lot.registration, label: "Lottery", kind: "event" });
      out.markers.push({ date: lot.start, label: "H-1B start", kind: "event" });
      out.segments.push({ from: today, to: lot.start, kind: "bad", label: "Not authorized" });
      out.segments.push({ from: lot.start, to: out.horizonEnd, kind: "warn", label: "H-1B if selected" });
      lotteryPath(true);
      out.steps.push("Ask employers early which visa they would use for you.");
    }
    if (location === "outside_us" && !(isCA || isMX)) {
      flag("policy", "You're outside the U.S.",
        "A $100,000 fee targets certain new H-1B petitions for people outside the U.S. Courts have blocked it since June 2026 while appeals continue; this could change.",
        "Policy watch, as of Oct 30, 2026.");
    }
    if (isCA || isMX) {
      out.paths.push({ name: "H-1B through the lottery", best: false, tag: "Cap-subject",
        text: `Backup option. Registration in March ${lot.registration.getUTCFullYear()}, start Oct 1, ${lot.start.getUTCFullYear()} at the earliest.`,
        notes: ["Petitions for people outside the U.S. could face the $100,000 fee if courts allow it."] });
    }
  }

  /* ---------- date sanity ---------- */
  if (out.authUntil && out.authUntil < today) {
    flag("high", "A document shows an end date in the past", `The authorization end date ${fmt(out.authUntil)} has passed. Check the date you entered.`, "Fact check: date before today.");
  }
  if (out.authUntil && out.canStart && out.authUntil >= start) {
    const left = daysBetween(start, out.authUntil);
    if (left < 120 && status !== "H-1B" && !out.flags.some(f => f.sev === "high")) {
      flag("medium", "Short runway after the start date", `Only ${monthsText(left)} of authorization after starting.`, "Fact check: end date close to start.");
    }
  }
  if (out.risk !== "ok" && out.flags.some(f => f.sev === "high")) out.risk = "bad";

  /* order flags: high, medium, policy, info */
  const order = { high: 0, medium: 1, policy: 2, info: 3 };
  out.flags.sort((a, b) => order[a.sev] - order[b.sev]);
  out.markers = out.markers.filter(m => m.date);
  const latest = Math.max(...out.markers.map(m => +m.date), +out.horizonEnd);
  out.horizonEnd = new Date(Math.min(latest + 60 * 86400000, +addDays(today, 1100)));
  out.segments.forEach(s => { if (+s.to > +out.horizonEnd || +s.to === +addDays(today, 600)) s.to = out.horizonEnd; });

  out.questions = [];
  return out;
}

function defaultQuestions_unused(r, facts) {
  const q = [];
  if (r.status === "H-1B") {
    if (!v(facts, "first_h1b_start")) q.push("Could you share the approval notice from your first H-1B?");
    q.push("Have you spent long periods outside the U.S. since your first H-1B? (Time abroad can be added back.)");
    q.push("Could you share your three most recent pay stubs?");
  } else if (r.status.startsWith("F-1")) {
    
    q.push("Who is your school's designated school official (DSO) for the I-983?");
  } else if (r.status === "H-4 EAD") {
    q.push("When do you plan to file your next EAD renewal?");
    q.push("Is there anything coming up in your spouse's H-1B case we should plan around?");
  } else if (r.status === "Not in U.S. status") {
    q.push("When could you travel to start in person?");
    q.push("Could you share your degree certificate and transcript for the visa filing?");
  }
  return q;
}


function statusToRules(status) {
  if (status === "H-1B") return "H-1B";
  if (status === "F-1 STEM OPT") return "F-1 STEM OPT";
  if (status === "F-1 OPT") return "F-1 OPT";
  if (status === "H-4 EAD" || status === "Other EAD") return "H-4 EAD";
  return "Not in U.S. status";
}

function countryFor(status) {
  if (status === "TN (Canada)") return "Canada";
  if (status === "TN (Mexico)") return "Mexico";
  if (status === "E-3 (Australia)") return "Australia";
  if (status === "H-1B1 (Chile or Singapore)") return "Chile";
  return "";
}

function buildFacts(c, verified) {
  const i = c.intake; const F = {};
  const put = (k, value, source, conf) => { F[k] = { value: value || "", source, conf: conf || "medium" }; };
  const ans = "Your answer";
  if (i.choice === "clear" || i.status === "Green card pending (work permit)") put("current_status", "No filing needed", ans);
  else if (i.choice === "unsure" || !i.status) put("current_status", "", ans);
  else put("current_status", statusToRules(i.status), ans);
  const isEad = ["F-1 OPT", "F-1 STEM OPT", "H-4 EAD", "Other EAD"].includes(i.status);
  put("status_until", isEad ? "" : (i.until || ""), ans);
  put("petition_until", "", ans);
  put("ead_category", i.status === "F-1 STEM OPT" ? "C03C" : "", ans);
  put("ead_until", isEad ? (i.until || "") : "", ans);
  put("first_h1b_start", i.firstH1b || "", ans);
  put("i140_approved", i.i140 || (i.status === "H-1B" ? "unknown" : "no"), ans);
  put("country_of_citizenship", countryFor(i.status), ans);
  put("location", i.location || "in_us", ans);
  put("highest_degree", c.degree.level, "Resume", "high");
  put("degree_field", c.degree.field, "Resume", "high");
  put("degree_years", c.degree.years, "Resume", "medium");
  put("o1_signals", "", "Resume");
  if (verified) {
    for (const [k, val] of Object.entries(verified.facts || {})) {
      if (!val || !val.value) continue;
      if (k === "citizenship") { F.country_of_citizenship = { value: val.value, source: val.source, conf: val.conf }; continue; }
      if (k in F || ["status_until","petition_until","ead_until","first_h1b_start","i140_approved","current_status","ead_category"].includes(k)) F[k] = { value: val.value, source: val.source, conf: val.conf };
    }
  }
  return F;
}

function requirements(c, analysis) {
  const i = c.intake, s = i.status, until = parseISO(i.until);
  const R = [];
  const add = (key, when, title, text) => R.push({ key, when, title, text });
  if (i.choice === "clear") return R;
  if (s === "H-1B") {
    add("h1b_transfer", "now", "File an H-1B transfer", "A new petition from the employer. No lottery, because you were already counted under the cap.");
    const limitHigh = analysis && analysis.flags.some(f => f.sev === "high" && /6-year/.test(f.title));
    if (limitHigh) add("green_card", "soon", "Start a green card case", "Needed to extend H-1B time past the 6-year limit.");
  } else if (s === "F-1 STEM OPT") {
    add("stem_opt", "now", "Use E-Verify and sign Form I-983", "Required to employ you on STEM OPT. No filing fee.");
    add("h1b_new", "later", "Register you in the H-1B lottery", `Needed to stay past ${until ? fmt(until) : "the end of STEM OPT"}. Only works if selected.`);
  } else if (s === "F-1 OPT") {
    add("opt", "now", "Nothing to file today", "You can work on your OPT card.");
    add("stem_opt", "later", "Support a STEM OPT extension", "If their degree qualifies: E-Verify and Form I-983.");
    add("h1b_new", "later", "Register you in the H-1B lottery", "Needed for the long term. Only works if selected.");
  } else if (s === "Green card pending (work permit)") {
    add("aos_ead", "now", "Nothing to file", "You may ask them to confirm the job offer on Form I-485 Supplement J.");
  } else if (s === "H-4 EAD" || s === "Other EAD") {
    add("dep_ead", "now", "Nothing to file", "You renew your own permit. Track the renewal date.");
  } else if (/^TN/.test(s)) {
    add("tn", "now", "Write a TN support letter", "Matched to the job's duties; approved at the border or a consulate.");
  } else if (/^E-3|^H-1B1/.test(s)) {
    add("e3", "now", "File an LCA and support the visa", "Separate quota that rarely fills.");
  } else if (s === "O-1") {
    add("o1", "now", "File an O-1 petition", "Needs evidence of extraordinary ability.");
  } else if (/^None yet/.test(s)) {
    add("h1b_new", "now", "Register you in the H-1B lottery", "No other route was selected. Start Oct 1 at the earliest, only if selected.");
  }
  return R;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function isoOf(y, m, d) { return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`; }

function lastDay(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

function findDates(text) {
  const out = []; const t = text;
  const push = (i, len, iso, kind) => out.push({ i, len, iso, kind, raw: t.substr(i, len) });
  let m;
  const r1 = /(\d{1,2})\/(\d{1,2})\/(\d{4})/g; while ((m = r1.exec(t))) push(m.index, m[0].length, isoOf(+m[3], +m[1] - 1, +m[2]), "day");
  const r2 = /\b(\d{4})-(\d{2})-(\d{2})\b/g; while ((m = r2.exec(t))) push(m.index, m[0].length, `${m[1]}-${m[2]}-${m[3]}`, "day");
  const r3 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi; while ((m = r3.exec(t))) push(m.index, m[0].length, isoOf(+m[3], MONTHS[m[1].toLowerCase()], +m[2]), "day");
  const r4 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/gi;
  while ((m = r4.exec(t))) { if (out.some(o => m.index >= o.i && m.index < o.i + o.len)) continue; push(m.index, m[0].length, { y: +m[2], m: MONTHS[m[1].toLowerCase()] }, "month"); }
  const r5 = /\bin (\d{4})\b/gi; while ((m = r5.exec(t))) { if (out.some(o => m.index + 3 >= o.i && m.index + 3 < o.i + o.len)) continue; push(m.index + 3, 4, { y: +m[1], m: 9 }, "year"); }
  return out.sort((a, b) => a.i - b.i);
}

function parseSituation(text) {
  const t = " " + text.toLowerCase() + " ";
  const ev = {}; const r = { choice: "", status: "", until: "", firstH1b: "", i140: "", location: "in_us" };
  const hit = (re, key) => { const m = t.match(re); if (m) ev[key] = m[0].trim(); return !!m; };
  if (hit(/green card (is )?pending|adjustment of status|\baos\b/, "status")) { r.choice = "permit"; r.status = "Green card pending (work permit)"; }
  else if (hit(/(don'?t|do not|never|won'?t|will not) need (any )?(visa )?sponsor\w*|no sponsorship|u\.?s\.? citizen|green card holder|permanent resident|have a green card/, "status")) { r.choice = "clear"; }
  else if (hit(/stem[\s-]*opt/, "status")) { r.choice = "permit"; r.status = "F-1 STEM OPT"; }
  else if (hit(/\bopt\b/, "status")) { r.choice = "permit"; r.status = "F-1 OPT"; }
  else if (hit(/\bh-?4\b/, "status")) { r.choice = "permit"; r.status = "H-4 EAD"; }
  else if (hit(/\bh-?1b1\b/, "status")) { r.choice = "needs"; r.status = "H-1B1 (Chile or Singapore)"; }
  else if (hit(/\bh-?1-?b\b/, "status")) { r.choice = "needs"; r.status = "H-1B"; }
  else if (hit(/\btn\b/, "status")) { r.choice = "needs"; r.status = /mexic/.test(t) ? "TN (Mexico)" : /canad/.test(t) ? "TN (Canada)" : "TN"; }
  else if (hit(/\be-?3\b/, "status")) { r.choice = "needs"; r.status = "E-3 (Australia)"; }
  else if (hit(/\bo-?1\b/, "status")) { r.choice = "needs"; r.status = "O-1"; }
  else if (hit(/\bead\b|work permit/, "status")) { r.choice = "permit"; r.status = "Other EAD"; }
  else if (hit(/not sure|don'?t know|unsure/, "status")) { r.choice = "unsure"; }
  const PLACES = "toronto|vancouver|montreal|canada|mexico|india|bangalore|bengaluru|hyderabad|pune|delhi|mumbai|chennai|london|uk|europe|germany|berlin|brazil|china|philippines|nigeria|australia|singapore";
  const lm = t.match(new RegExp(`outside the u\\.?s|abroad|\\b(in|from|living in|based in|moving from) (${PLACES})\\b`));
  if (lm) { r.location = "outside_us"; ev.location = lm[0].trim(); }
  if (!r.choice && /need (a |an )?(visa|sponsorship|work permit)|require (visa )?sponsorship/.test(t)) { r.choice = "needs"; ev.status = ev.status || "needs sponsorship"; if (r.location === "outside_us") r.status = "None yet (I'm outside the U.S.)"; }
  if (r.status === "" && (r.choice === "" || r.choice === "needs") && r.location === "outside_us") { r.choice = "needs"; r.status = "None yet (I'm outside the U.S.)"; }
  if (/i-?140[^.]*approved|approved i-?140/.test(t)) { r.i140 = "yes"; ev.i140 = "approved I-140"; }
  else if (/no i-?140|i-?140 (is )?not|without (an )?i-?140/.test(t)) { r.i140 = "no"; ev.i140 = "no I-140"; }
  for (const d of findDates(text)) {
    const before = text.slice(Math.max(0, d.i - 45), d.i).toLowerCase();
    const isFirst = /first|started|began|initial/.test(before);
    let iso = d.iso;
    if (typeof iso === "object") iso = isFirst ? isoOf(iso.y, iso.m, 1) : isoOf(iso.y, iso.m, lastDay(iso.y, iso.m));
    if (isFirst && !r.firstH1b) { r.firstH1b = iso; ev.firstH1b = d.raw; }
    else if (!isFirst && !r.until) { r.until = iso; ev.until = d.raw; }
  }
  return { ...r, evidence: ev };
}

function nextQuestion(p) {
  if (!p.choice || p.choice === "unsure") return { key: "status", label: p.choice === "unsure" ? "No problem. Which of these is closest?" : "Which status are you on, or will you need?", type: "status" };
  if (p.status === "TN") return { key: "status", label: "Which TN is it?", type: "tn" };
  if (["permit"].includes(p.choice) && p.status !== "Green card pending (work permit)" && !p.until) return { key: "until", label: "When does your work permit end?", type: "date" };
  if (p.status === "H-1B" && !p.until) return { key: "until", label: "Until when is your current H-1B status valid?", type: "date" };
  if (p.status === "H-1B" && !p.firstH1b) return { key: "firstH1b", label: "When did your first H-1B start?", type: "date" };
  if (p.status === "H-1B" && !p.i140) return { key: "i140", label: "Do you have an approved I-140?", type: "yesno" };
  return null;
}

const ALL_STATUSES = STATUS_OPTIONS.needs.concat(STATUS_OPTIONS.permit);
/* ---------- Runway for an individual (no company policy) ---------- */
function runwayFor(parsed, startISO, todayOverride) {
  const c = { intake: { choice: parsed.choice, status: parsed.status, until: parsed.until, firstH1b: parsed.firstH1b, i140: parsed.i140, location: parsed.location || "in_us" }, degree: { level: "", field: "", years: "" } };
  const facts = buildFacts(c, null);
  const job = { title: "a new job", start: startISO || iso(addDays(todayOverride || todayUTC(), 45)) };
  const analysis = analyze(facts, job, todayOverride);
  const reqs = parsed.choice === "clear" ? [] : requirements(c, analysis);
  return { analysis, reqs };
}
const ENGINE_VERSION = RULES_VERSION;
export { parseSituation, nextQuestion, runwayFor, analyze, buildFacts, requirements, findDates, yarrowMark,
  STATUS_OPTIONS, ALL_STATUSES, COST_TIME, SOURCES, RULES_VERSION, ENGINE_VERSION, parseISO, iso, fmt, addDays, todayUTC, daysBetween };
