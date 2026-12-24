const path = require('path');
const fs = require('fs');
const TwogereSafetyBot = require(path.join(__dirname, '..', 'safety-bot.js'));
const TwogereCrisis = require(path.join(__dirname, '..', 'crisis-protocol.js'));
const groq = require('./groq');

/* File-backed store so profiles, audit log and stats survive restarts */
const DATA_FILE = path.join(__dirname, 'data.json');
const store = {
  load: () => { try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { return {}; } },
  save: (obj) => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(obj, null, 2)); } catch (e) { console.error('[store] save failed:', e.message); } },
};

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
};

const bot = new TwogereSafetyBot({ engine: TwogereCrisis, store });
bot.start(2000);

bot.on('scan', ({ msg, result }) => console.log(`[scan] ${msg.author}: score=${result.score} tier=${result.tier.name}`));
bot.on('action', ({ step, tier, msg }) => console.log(`[action] ${tier || ''} ${step} (${msg && msg.author || ''})`));
bot.on('checkin', ({ author, tier }) => console.log(`[checkin] -> ${author} (${tier})`));
bot.on('dispatch-pending', ({ step, author, tier }) => console.log(`[dispatch QUEUED] ${step} — ${author} (${tier})`));
bot.on('dispatch-sent', ({ sentTo, step }) => console.log(`[dispatch SENT] ${sentTo}: ${step}`));

module.exports = { bot, engine, TwogereCrisis };
