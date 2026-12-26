const path = require('path');
const TwogereSafetyBot = require(path.join(__dirname, '..', 'safety-bot.js'));
const TwogereCrisis = require(path.join(__dirname, '..', 'crisis-protocol.js'));
const TwogereStaff = require(path.join(__dirname, '..', 'staff-standards.js'));
const groq = require('./groq');
const { createVaultStore } = require('./secure-store');

/* Encrypted, retention-bounded store so profiles, audit log and stats survive
   restarts without sitting on disk as readable health data */
const DATA_FILE = path.join(__dirname, 'data.json');
const store = createVaultStore(DATA_FILE, {
  secret: process.env.TWOGERE_DATA_KEY || null,
  retentionDays: Number(process.env.SAFETY_LOG_RETENTION_DAYS) || 365,
});

/* Hybrid engine: deterministic rules always run; Groq adds an AI second opinion
   when a key is configured. The bot tier logic uses the blended score. */
const engine = {
  analyze(text) {
    const rules = TwogereCrisis.analyze(text);
    if (!groq.available()) return rules;
    engine._lastAi = null;
    return rules; // async AI blend happens in analyzeAsync; rules keep the bot non-blocking
  },
  async analyzeAsync(text) {
    const rules = TwogereCrisis.analyze(text);
    let ai = null;
    try { ai = await groq.classifyRisk(text); }
    catch (e) { console.warn('[groq] classify failed, falling back to rules:', e.message); }
    return groq.combine(rules, ai);
  },
  nearestClinic: TwogereCrisis.nearestClinic,
  screenOutgoing: TwogereCrisis.screenOutgoing,
};

const bot = new TwogereSafetyBot({ engine: TwogereCrisis, store, staff: TwogereStaff });
bot.start(2000);

bot.on('scan', ({ msg, result }) => console.log(`[scan] ${msg.author}: score=${result.score} tier=${result.tier.name}`));
bot.on('action', ({ step, tier, msg }) => console.log(`[action] ${tier || ''} ${step} (${msg && msg.author || ''})`));
bot.on('checkin', ({ author, tier }) => console.log(`[checkin] -> ${author} (${tier})`));
bot.on('dispatch-pending', ({ step, author, tier }) => console.log(`[dispatch QUEUED] ${step} — ${author} (${tier})`));
bot.on('dispatch-sent', ({ sentTo, step }) => console.log(`[dispatch SENT] ${sentTo}: ${step}`));

module.exports = { bot, engine, TwogereCrisis };
