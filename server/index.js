require('dotenv').config();
const path = require('path');
const express = require('express');
const groq = require('./groq');
const { bot, engine } = require('./guardian');

const app = express();
app.use(express.json({ limit: '100kb' }));
const TwogereStaff = require(path.join(__dirname, '..', 'staff-standards.js'));

/* Staff gate for endpoints that expose member health data (names, risk histories,
   safety plans, dispatch queue). Set STAFF_TOKEN in server/.env.
   Unset = endpoints still answer (dev mode) but the console shouts about it. */
const crypto = require('crypto');
let staffWarned = false;
function requireStaff(req, res, next) {
  const token = process.env.STAFF_TOKEN;
  if (!token) {
    if (!staffWarned) { staffWarned = true; console.warn('[auth] STAFF_TOKEN not set — staff endpoints are UNPROTECTED. Set it in server/.env before real use.'); }
    return next();
  }
  const given = String(req.headers['x-staff-token'] || '').slice(0, 200);
  const a = Buffer.from(given), b = Buffer.from(token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'valid x-staff-token required for this endpoint' });
  }
  next();
}

/* The dashboard + hidden guardian console are served from the project root.
   CRITICAL GUARD: never let static serving leak secrets or member data —
   .env (API keys), .git history, the encrypted vault itself, logs, deps. */
app.use((req, res, next) => {
  if (/(^|[\/])\.env|(^|[\/])\.git|(^|[\/])server[\/]|node_modules|data\.json|\.log($|[?#])/.test(req.path)) {
    return res.status(404).end();
  }
  next();
});
app.use(express.static(path.join(__dirname, '..')));

/* Hygiene headers: no sniffing, no framing (clickjacking), no referrer leaks
   from pages that hint at health context, no caching of member-data APIs. */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/status', requireStaff, (req, res) => {
  res.json({
    ok: true,
    ai: { provider: 'groq', model: groq.MODEL, configured: groq.available() },
    guardian: { running: bot.running, ...bot.stats, activeGuard: bot.activeGuard },
  });
});

/* Hybrid risk analysis: rule engine + Groq second opinion */
app.post('/api/analyze', async (req, res) => {
  const text = String(req.body?.text || '').slice(0, 4000);
  if (!text.trim()) return res.status(400).json({ error: 'text required' });
  const result = await engine.analyzeAsync(text);
  res.json(result);
});

/* AI counselor companion reply (warm, safety-bounded prompts live in groq.js) */
app.post('/api/reply', async (req, res) => {
  const text = String(req.body?.text || '').slice(0, 4000);
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
  if (!groq.available()) return res.status(503).json({ error: 'GROQ_API_KEY not configured' });
  try { res.json({ reply: await groq.counselorReply(text, history) }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

/* Push a community message into the live guardian stream */
app.post('/api/message', (req, res) => {
  const { author, text, channel } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text required' });
  bot.submit({ author: String(author || 'anonymous').slice(0, 60), text: String(text).slice(0, 4000), channel: channel || 'community' });
  res.json({ queued: true });
});

/* One-tap "I need a human" — deliberately NOT gated on any detection score */
app.post('/api/help', (req, res) => {
  const author = String(req.body?.author || 'anonymous').slice(0, 60);
  const note = String(req.body?.note || '').slice(0, 300);
  const item = bot.requestHuman(author, note);
  res.json({ queued: true, owner: item.owner, respondBy: item.respondBy });
});

/* Member safety plan (Stanley-Brown) + consent choices from safety-plan.html */
app.post('/api/safety-plan', (req, res) => {
  const author = String(req.body?.author || 'me').slice(0, 60);
  const plan = req.body?.plan || {};
  bot.saveSafetyPlan(author, plan);
  if (req.body?.consent) {
    const c = req.body.consent;
    bot.setConsent(author, { location: c.location, emergencyContact: c.emergencyContact,
      contactName: c.contact && c.contact.name, contactPhone: c.contact && c.contact.phone });
  }
  res.json({ saved: true });
});

app.get('/api/safety-plan/:author', requireStaff, (req, res) => {
  const p = bot.profiles[req.params.author];
  if (!p) return res.status(404).json({ error: 'no profile' });
  res.json({ safetyPlan: p.safetyPlan, consent: p.consent, emergencyContact: p.emergencyContact, engagementPaused: !!p.engagementPaused });
});

app.get('/api/dispatch', requireStaff, (req, res) => {
  res.json({ pending: bot.pendingDispatch.map(d => ({ step: d.step, author: d.author, tier: d.tier, score: d.score, queuedAt: d.queuedAt, owner: d.owner, respondBy: d.respondBy, overdue: Date.now() > d.respondBy })) });
});

app.post('/api/dispatch/:index/approve', requireStaff, (req, res) => {
  const sent = bot.approveDispatch(Number(req.params.index));
  if (!sent) return res.status(404).json({ error: 'no such queued dispatch' });
  res.json({ sent });
});

app.post('/api/dispatch/:index/dismiss', requireStaff, (req, res) => {
  const item = bot.dismissDispatch(Number(req.params.index), String(req.body?.reason || 'assessed not needed'));
  if (!item) return res.status(404).json({ error: 'no such queued dispatch' });
  res.json({ dismissed: true });
});

/* Member rights (Uganda DPA 2019 / GDPR style). Staff executes on a verified
   member request: erasure ("forget me") and access/export of their record. */
app.post('/api/forget/:author', requireStaff, (req, res) => {
  const removed = bot.forget(req.params.author);
  if (!removed) return res.status(404).json({ error: 'no record for that member' });
  res.json({ forgotten: true });
});

app.get('/api/export/:author', requireStaff, (req, res) => {
  const data = bot.exportMember(req.params.author);
  if (!data) return res.status(404).json({ error: 'no record for that member' });
  res.json(data);
});

/* Publish screen (stateless, no member stored): lets the composer warn a writer
   BEFORE a post could trigger another struggling member. */
app.post('/api/screen', (req, res) => {
  const text = String(req.body?.text || '').slice(0, 4000);
  if (!text.trim()) return res.status(400).json({ error: 'text required' });
  res.json(engine.screenOutgoing(text));
});

/* Staff roster + MoH credential status (who may hold an escalation). */
app.get('/api/staff', requireStaff, (req, res) => {
  res.json({
    standards: TwogereStaff.STANDARDS,
    roster: TwogereStaff.ROSTER.map(p => ({ ...p, credential: TwogereStaff.credentialStatus(p) })),
  });
});

/* Store-compliance requirement (Apple 5.1.1(v) / Google Play account-deletion
   policy): every account must be deletable via a public web entry point.
   Responds identically whether or not a record exists — no enumeration. */
app.post('/api/account-delete', (req, res) => {
  const author = String(req.body?.author || 'me').slice(0, 60);
  bot.forget(author);
  res.json({ received: true, note: 'All Twogere records for this account are erased or scheduled for erasure within 30 days.' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Twogere backend on http://localhost:${PORT}`);
  console.log(groq.available()
    ? `Groq AI second opinion: ACTIVE (${groq.MODEL})`
    : 'Groq AI second opinion: OFF — running rules-only. Add GROQ_API_KEY to server/.env to enable.');
});
