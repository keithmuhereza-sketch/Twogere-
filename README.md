# Twogere

A peer-support web app for people living with depression — built around one rule: **a person, never an AI, decides what happens in a crisis.**

Twogere combines a member dashboard (mood check-in, journal, safety plan, breathing tools, peer circles) with a background **safety guardian** that reads posts for signs of danger. When risk rises, the guardian queues a dispatch card with a named, credential-checked staff owner and a response deadline — but the escalation itself is confirmed by a human.

## The safety model

- **Risk engine** ([crisis-protocol.js](crisis-protocol.js)) — weighted lexicons (English, Luganda, indirect phrasing, clinical categories, minor signals) score every message into tiers: Safe / Watch / Elevated / High / Imminent. Negation and idioms are handled so "no reason to live" is never downgraded and figure-of-speech doesn't false-alarm.
- **Peer-contagion screen** — outbound posts are judged for *reader* impact, separately from writer risk: graphic method details are **held** (never published), glorification or peer attacks are **blurred** with a safe notice. Based on WHO suicide-safe content guidance.
- **Human-in-the-loop dispatch** ([safety-bot.js](safety-bot.js)) — per-tier SLAs with owners, overdue watchdog, post-escalation outcome checks. Dispatch to clinics or emergency services is never automatic.
- **One-tap help** — the green button reaches a person regardless of what the classifier says, and works even when the server is down (it tells you so honestly).
- **Transparency** — the AI companion discloses it is an AI; members see exactly what triggers guardian action and are always told if anyone is contacted on their behalf.
- **Credential routing** ([staff-standards.js](staff-standards.js)) — dispatch only goes to staff with current Ugandan MoH-sector credentials (UMDPC / AHPC registration, annual renewal, crisis training). Expired credential → the card shows *UNASSIGNED*, not a fake name. *(The demo roster is fictional.)*

## Privacy & security

- Safety-plan and consent choices live **on your device first**.
- Crisis data on the server is encrypted at rest (AES-256-GCM) and tamper-sealed; audit logs reference messages by a one-way code, never the words.
- Retention enforced in code: audit entries expire after 365 days, risk-score history keeps 20 entries.
- Verified account deletion and data export (`/api/account-delete`, `/api/forget/:author`, `/api/export/:author`) — the receipts are logged.
- No ads, no analytics, no trackers, no geolocation/camera/microphone permissions.
- Optional device **screen lock** ([auth.html](auth.html)): PBKDF2-hashed passcode, rate-limited, with lock management from the privacy page.
- Dashboard interface in **ten languages**: English, Luganda, Kiswahili, Kinyarwanda, French, Spanish, Portuguese, German, Arabic (right-to-left) and Hindi (language choice stays on-device; missing strings fall back to English).
- Optional **mood history**: off by default; when switched on, one entry per day is kept on the device only — never sent.
- Plain-language policy in [privacy.html](privacy.html); store-rule mapping in [store-compliance.html](store-compliance.html); Data-Safety / nutrition-label answers in [store/datasafety.json](store/datasafety.json).

## Running it

**Without a server (offline demo):** open `index.html` in a desktop browser. The dashboard, safety plan, screen lock, and guardian console all run browser-side; help buttons fall back to honest offline instructions.

**With the backend:**

```bash
cd server
npm install
copy .env.example .env   # fill in the values (see below)
node index.js            # http://localhost:3000
```

`.env` keys: `TWOGERE_DATA_KEY` (encrypts the vault), `STAFF_TOKEN` (gates staff endpoints), `GROQ_API_KEY` (optional AI second-opinion; the app works on its rules alone without it). `.env` and `server/data.json` are gitignored.

**Tests:** `safety-tests.js` is the clinician-reviewable scenario suite (missed escalations vs. false alarms, tracked separately) and is also runnable from the guardian console.

## Pages

| Page | What it is |
|---|---|
| `index.html` | Member dashboard: mood check-in, tools, peer circles, one-tap help |
| `safety-plan.html` | Stanley-Brown safety plan, stored on-device, shareable with a counselor |
| `auth.html` | Screen-lock gate (passcode) |
| `safety-bot.html` | Staff guardian console: dispatch queue, audit trail, member-view feed preview, staffing check, scenario tests |
| `crisis-protocol.html` | The escalation rules, in the open |
| `privacy.html` | Your privacy in plain words, wipe/export/delete controls |
| `store-compliance.html` | Apple / Google Play / Uganda DPA checklist |

## Status — what still needs a human

This codebase is built and browser-verified, but going live requires: Node + secret keys on a host, clinician sign-off of the trigger lexicons (including native-speaker validation of the Luganda terms), **native-speaker review of all nine non-English interface translations — Luganda, Kiswahili, Kinyarwanda, French, Spanish, Portuguese, German, Arabic and Hindi (current strings are best-effort drafts)**, a real MoH-verified staff roster, the App Store Connect / Play Console questionnaires, and registration as a data controller with Uganda's NDPA. The checklists in `store-compliance.html` itemize each.

---

*Twogere is a support community, not an emergency service. In immediate danger, call 999 / 112.*
