require('dotenv').config();
let GroqClient = null;
try { ({ default: GroqClient } = require('groq-sdk')); } catch (e) { /* sdk not installed yet */ }

const MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-specdec';
const apiKey = process.env.GROQ_API_KEY && !/paste-your-key/.test(process.env.GROQ_API_KEY) ? process.env.GROQ_API_KEY : null;

let client = null;
if (GroqClient && apiKey) client = new GroqClient({ apiKey });

function available() { return !!client; }

/* Strip obvious PII before anything leaves for classification */
function redact(text) {
  return String(text)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/(\+?\d[\d\s().-]{7,}\d)/g, '[number]');
}

const CLASSIFY_SYSTEM = `You are Twogere's safety classifier for a depression peer-support app.
Analyze the user message for risk of harm. Harm may be directed at SELF or at OTHERS (e.g. "kill him", "hurt John" both count).
Reply with ONLY valid JSON, no markdown:
{
 "risk": 0-100,
 "direction": "self" | "other" | "both" | "none",
 "imminent": true|false,
 "figurative": true|false,
 "concern_for_others": true|false,
 "signals": ["short list of what you detected"],
 "rationale": "one sentence"
}
Rules:
- Figurative speech ("this homework is killing me", "she hurt my feelings"), movie/game talk, and quoting others = low risk.
- Negation ("I don't want to die") is much lower risk than the affirmative.
- Plan + means + time + farewell language = imminent.
- Someone reporting a friend's ideation = concern_for_others true, moderate risk, direction reflects the at-risk person.`;

async function classifyRisk(text) {
  if (!available()) return null;
  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.1,
    max_tokens: 300,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: CLASSIFY_SYSTEM },
      { role: 'user', content: redact(text).slice(0, 2000) },
    ],
  });
  try { return JSON.parse(completion.choices[0].message.content); }
  catch (e) { return null; }
}

const REPLY_SYSTEM = `You are a warm, AI-powered crisis-support companion inside the Twogere app, speaking with a person who may be depressed or in distress.
Be brief (2-4 short sentences), calm, human in tone. Never diagnose, never lecture, never minimize.
You are an AI companion, not a person: never claim to be human. If the user asks whether you are real or human, answer honestly and kindly, and offer to connect them to a human counselor.
Ask one gentle open question that invites them to keep talking. If danger seems imminent, encourage staying in the app where a counselor is coming, and mention emergency services (999/112) as an option, not an order.
Never celebrate or encourage weight loss, purging, self-harm, substance use, grandiose or delusional claims — respond with concern and a professional-referral nudge instead.`;

async function counselorReply(text, history = []) {
  if (!available()) return null;
  const messages = [
    { role: 'system', content: REPLY_SYSTEM },
    ...history.slice(-6),
    { role: 'user', content: redact(text).slice(0, 2000) },
  ];
  const completion = await client.chat.completions.create({
    model: MODEL, temperature: 0.6, max_tokens: 220, messages,
  });
  return completion.choices[0].message.content;
}

/* Blend rule-engine verdict with Groq verdict. Groq refines, never silently overrides a high rule score. */
function combine(rulesResult, groqResult) {
  if (!groqResult) return { ...rulesResult, ai: null };
  const aiRisk = Math.max(0, Math.min(100, Number(groqResult.risk) || 0));
  const blended = Math.max(rulesResult.score, Math.round(0.6 * aiRisk + 0.4 * rulesResult.score));
  const finalScore = groqResult.figurative ? Math.min(blended, 15) : blended;
  return { ...rulesResult, score: finalScore, ai: groqResult };
}

module.exports = { available, classifyRisk, counselorReply, combine, redact, MODEL };
