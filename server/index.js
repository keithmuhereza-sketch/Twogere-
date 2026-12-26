require('dotenv').config();
const path = require('path');
const express = require('express');
const groq = require('./groq');
const { bot, engine } = require('./guardian');

const app = express();
app.use(express.json({ limit: '100kb' }));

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

/* The dashboard + hidden guardian console are served from the project root */
app.use(express.static(path.join(__dirname, '..')));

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

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Twogere backend on http://localhost:${PORT}`);
  console.log(groq.available()
    ? `Groq AI second opinion: ACTIVE (${groq.MODEL})`
    : 'Groq AI second opinion: OFF — running rules-only. Add GROQ_API_KEY to server/.env to enable.');
});
