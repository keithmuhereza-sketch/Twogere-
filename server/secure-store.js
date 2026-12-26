/* Vault for the guardian's crisis data — AES-256-GCM encryption at rest.
 *
 * Why: profiles, risk histories, safety plans and the audit trail are sensitive
 * health data (Uganda Data Protection Act 2019 / HIPAA-style handling). A plain
 * data.json is a breach waiting to happen.
 *
 * Key comes from TWOGERE_DATA_KEY in server/.env. Without a key the store still
 * works (so the app never silently dies) but loudly warns on every save.
 *
 * File format: { v:1, iv: base64, tag: base64, data: base64 } — GCM gives us
 * both secrecy AND tamper detection: if anyone edits the file, reading fails.
 */
const fs = require('fs');
const crypto = require('crypto');

const ALGO = 'aes-256-gcm';
const MAGIC = 'twogere-vault-v1';

function deriveKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest(); // 32 bytes
}

function createVaultStore(DATA_FILE, { secret, retentionDays = 365 } = {}) {
  const key = secret ? deriveKey(secret) : null;
  let warned = false;

  const cutoff = () => Date.now() - retentionDays * 24 * 60 * 60 * 1000;

  return {
    encrypted: !!key,
    load() {
      let raw;
      try { raw = fs.readFileSync(DATA_FILE, 'utf8'); } catch (e) { return {}; }
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) { return {}; }

      if (!parsed || parsed.__format !== MAGIC) return parsed || {}; // legacy plaintext (pre-vault)

      if (!key) { console.error('[vault] data file is ENCRYPTED but TWOGERE_DATA_KEY is not set — cannot read guardian state'); return {}; }
      try {
        const iv = Buffer.from(parsed.iv, 'base64');
        const tag = Buffer.from(parsed.tag, 'base64');
        const data = Buffer.from(parsed.data, 'base64');
        const d = crypto.createDecipheriv(ALGO, key, iv);
        d.setAuthTag(tag);
        return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
      } catch (e) {
        console.error('[vault] cannot decrypt (wrong key or tampered file):', e.message);
        return {};
      }
    },
    save(obj) {
      /* retention: crisis audit logs are kept for a bounded period, not forever */
      if (Array.isArray(obj.log)) {
        const cut = cutoff();
        obj.log = obj.log.filter(e => !e.at || e.at >= cut);
      }
      const json = JSON.stringify(obj, null, 2);
      try {
        if (!key) {
          if (!warned) { warned = true; console.warn('[vault] NO TWOGERE_DATA_KEY — crisis data is being stored as PLAIN TEXT. Set a key in server/.env.'); }
          fs.writeFileSync(DATA_FILE, json);
          return;
        }
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv(ALGO, key, iv);
        const data = Buffer.concat([c.update(json), c.final()]);
        fs.writeFileSync(DATA_FILE, JSON.stringify({
          __format: MAGIC, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'),
        }, null, 2));
      } catch (e) {
        console.error('[vault] save failed:', e.message);
      }
    },
  };
}

module.exports = { createVaultStore };
