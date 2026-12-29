# Yarrow Runway

A free U.S. work authorization runway checker, plus a waitlist page for hiring teams. Built for a Product Hunt launch.

- **`/`** – the checker. People describe their visa in plain words and get their timeline, key dates, what a new employer would need to do (with typical time and cost), what to watch out for, and next steps. They can copy a summary for a recruiter or a share link.
- **`/teams`** – "Yarrow for hiring teams" waitlist. Sign-ups are saved with their place in line (#N) and where they came from (e.g. `producthunt.com`).
- **`/privacy`** – privacy page (fill in the `[PLACEHOLDERS]` before launch).

No dependencies. Node 22.13 or newer runs everything: web server, SQLite database and the optional AI call.

## Run it locally

```bash
node -v          # must be 22.13+
npm start        # http://localhost:8080
npm test         # 35 end-to-end checks
```

## How it works

```
Browser ──> public/app.js ──POST /api/understand──> server.js ──> parseSituation() rules
   │            │                                       └─(optional)─> lib/ai.js ─> your AI model
   │            └─ runwayFor() in public/engine.js (same rules run in the browser; works offline)
   └─ public/teams.js ──POST /api/waitlist──> SQLite (data/yarrow.db)
```

- **`public/engine.js`** is the brain: immigration rules (H-1B transfer and 6-year limit, OPT, STEM OPT, cap-gap, H-4 EAD, TN, E-3, H-1B1, O-1) and the plain-language reader. The same file runs in the browser and on the server.
- **Rules first, AI second.** Anything stated explicitly ("H-1B", a date) always wins. The AI only fills gaps in messy sentences. If the AI or the server is down, the page still works with rules.
- **Privacy.** Checker text is never stored or logged. Share links keep details after the `#`, which browsers never send to the server. Feedback stores only counts.

## Choosing an AI (optional)

Copy `.env.example` to `.env` (or set the variables on your host).

| You want | Set |
|---|---|
| No AI (rules only) | `AI_PROVIDER=none` (default) |
| Anthropic | `AI_PROVIDER=anthropic`, `AI_API_KEY`, `AI_MODEL` (e.g. a Claude Haiku model) |
| OpenAI | `AI_PROVIDER=openai`, `AI_API_KEY`, `AI_MODEL` |
| A model you run yourself (Ollama, vLLM, LM Studio) or a host like Together/Fireworks | `AI_PROVIDER=openai-compatible`, `AI_BASE_URL` (e.g. `http://localhost:11434/v1`), `AI_MODEL`, and `AI_API_KEY` if the host needs one |

If your OpenAI-compatible server rejects `response_format`, set `AI_JSON_MODE=0`. Use a plan where the provider doesn't train on your data, and name the provider in `privacy.html`.

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/understand` | `{ text }` → `{ parsed, next }`. 30/min per IP. Text ≤ 1,200 chars, never stored. |
| POST | `/api/waitlist` | `{ email, consent: true, name?, company?, role?, size?, hires?, ats?, note?, source? }` → `{ position }`. Dedupes by email, honeypot field `website`, 6/min per IP. |
| GET | `/api/waitlist/count` | Shown on `/teams` once there are 10+ sign-ups. |
| POST | `/api/feedback` | `{ verdict: "right"|"wrong", status }`, counts only. |
| GET | `/api/admin/waitlist.csv` | Header `Authorization: Bearer $ADMIN_TOKEN`. Returns 404 without it. |
| GET | `/api/health` | Rules version and AI mode. |

Download sign-ups: open **yourdomain.com/admin** and paste your `ADMIN_TOKEN`, or from a terminal:

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://yourdomain.com/api/admin/waitlist.csv -o waitlist.csv
```

## Deploy

The app needs **Node 22.13+** and a **persistent disk** for `data/` (SQLite). Set `TRUST_PROXY=1` behind a load balancer so rate limits see real visitor IPs.

**Render (easiest):** push this folder to GitHub, then in Render choose New > Blueprint and pick the repo. The default `render.yaml` is the free tier with Supabase (see below). `render.paid.yaml` instead creates the service, a 1 GB disk at `/app/data`, a random `ADMIN_TOKEN` and `TRUST_PROXY=1`. The disk needs a paid instance type.

**Render free tier (no disk):** free services can't keep files and may restart at any time, so send the waitlist to a Google Sheet instead. Set it up with `apps-script/Code.gs` (instructions at the top of that file), use `render.free.yaml` as your `render.yaml`, and paste the sheet's web-app URL and secret when Render asks for `WAITLIST_SHEET_URL` and `WAITLIST_SHEET_SECRET`. Free services also sleep after 15 minutes without visitors; the first visit then takes up to a minute.

**Render free tier with Supabase:** create a free Supabase project, run `supabase/schema.sql` in its SQL Editor, the default `render.yaml` already uses it: paste `SUPABASE_URL` (Project Settings > Data API) and `SUPABASE_SECRET_KEY` (Project Settings > API Keys, a secret key) when Render asks. The secret key stays on the server only; never put it in the website files. Note that free Supabase projects can be paused after a period of inactivity.

Which store is used: Supabase if `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are set, otherwise Google Sheet if `WAITLIST_SHEET_URL` is set, otherwise SQLite. `/api/health` shows which.

**Railway / Fly.io (Docker):** the included `Dockerfile` works on all three. Attach a volume at `/app/data`, set `ADMIN_TOKEN`, `TRUST_PROXY=1` and any AI variables, and point your domain at it.

**A small VPS:** `git clone`, then run `npm start` under a process manager (systemd or pm2) behind Caddy or Nginx for HTTPS. Back up `data/yarrow.db` daily.

**Serverless later:** for Vercel or Cloudflare, move the database to Postgres (Neon/Supabase) or Cloudflare D1. The routes in `server.js` map one-to-one to serverless functions.

## Before you launch: checklist

- [ ] **Have an immigration attorney review the rules** in `public/engine.js` and the dated notes in `SOURCES`. Update `RULES_VERSION` whenever you change them. The $100,000 H-1B fee status in particular is still in court.
- [ ] Fill in `[DATE]`, `[CONTACT EMAIL]`, `[PROVIDER NAME]` and `[HOSTING PROVIDER, REGION]` in `public/privacy.html`.
- [ ] Set a long random `ADMIN_TOKEN` (`openssl rand -hex 24`).
- [ ] Check the cost and time ranges in `COST_TIME` with your attorney; they're shown as "typical".
- [ ] Optional: self-host the font (it loads from Google Fonts today) and add privacy-friendly analytics (e.g. Plausible) if you want visit counts; update the privacy page if so.
- [ ] Test on a phone, then share `yourdomain.com/teams?ref=producthunt` in the Product Hunt launch.

## Files

```
server.js          web server + API (zero dependencies)
lib/ai.js          optional AI adapter (Anthropic, OpenAI, any OpenAI-compatible server)
public/engine.js   rules + plain-language reader (shared by browser and server)
public/index.html  checker page        public/app.js    its logic
public/teams.html  waitlist page       public/teams.js  its logic
public/privacy.html, 404.html, styles.css, favicon.svg, og.png (social preview), robots.txt
test/run.js        35 end-to-end checks, including a mock local AI model
```

Not legal advice.
