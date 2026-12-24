/* Twogere Safety Guardian — autonomous background bot (v2)
 * Adds: per-member risk trends, persistent memory, re-engagement loops,
 * false-alarm tracking, watchdog heartbeat, enriched dispatch packages.
 * External dispatch still requires human confirmation.
 */
class TwogereSafetyBot {
  constructor({ engine, persistKey = 'twogere.guardian.state', store } = {}) {
    this.engine = engine;
    this.persistKey = persistKey;
    this.store = store || this._defaultStore();
    const saved = this.store.load() || {};
    this.profiles = saved.profiles || {};
    this.log = saved.log || [];
    this.stats = Object.assign(
      { scanned: 0, escalations: 0, checkinsSent: 0, dispatchesApproved: 0, dispatchesDismissed: 0, trendsFlagged: 0 },
      saved.stats
    );
    this.queue = [];
    this.pendingDispatch = [];
    this.activeGuard = saved.activeGuard || null;
    this.listeners = {};
    this.timer = null;
    this.startedAt = null;
    this.intervalMs = 2000;
    this.lastHeartbeat = 0;
    this.RESPONSE_WINDOW_MS = 20000; // demo scale; production: hours + SMS/phone ladder
  }

  /* ---------- storage ---------- */
  _defaultStore() {
    let mem = {};
    try { localStorage.getItem('x'); return {
      load: () => { try { return JSON.parse(localStorage.getItem(this.persistKey)) || {}; } catch (e) { return {}; } },
      save: (o) => { try { localStorage.setItem(this.persistKey, JSON.stringify(o)); } catch (e) {} },
    }; } catch (e) { return { load: () => mem, save: (o) => { mem = o; } }; }
  }
  _save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.store.save({
      profiles: this.profiles,
      log: this.log.slice(-200),
      stats: this.stats,
      activeGuard: this.activeGuard,
    }), 400);
  }

  /* ---------- event bus ---------- */
  on(evt, cb) { (this.listeners[evt] ||= []).push(cb); return this; }
  emit(evt, data) {
    (this.listeners[evt] || []).forEach(cb => cb(data));
    if (evt !== 'tick') this._record(evt, data);
  }

  /* ---------- lifecycle + watchdog ---------- */
  start(intervalMs = 2000) {
    if (this.timer) return;
    this.intervalMs = intervalMs;
    this.startedAt = Date.now();
    this.emit('status', { online: true });
    this.timer = setInterval(() => this._tick(), intervalMs);
  }
  stop() {
    clearInterval(this.timer); this.timer = null;
    this.emit('status', { online: false });
  }
  get running() { return !!this.timer; }
  isHealthy() { return this.running && Date.now() - this.lastHeartbeat < this.intervalMs * 4; }

  /* ---------- intake ---------- */
  submit(msg) {
    this.queue.push({ id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), ts: Date.now(), channel: 'community', ...msg });
  }

  _tick() {
    this.lastHeartbeat = Date.now();
    const batch = this.queue.splice(0, this.queue.length);
    batch.forEach(m => this._process(m));
    this._patrol();
    this.emit('tick', { queue: this.queue.length, stats: this.stats });
  }

  /* ---------- member profiles (temporal memory) ---------- */
  profile(author) {
    if (!this.profiles[author]) this.profiles[author] = {
      history: [], lastSeen: 0, approved: 0, dismissed: 0,
      pendingCheckin: null, consent: { location: false, emergencyContact: false },
    };
    return this.profiles[author];
  }

  _trendMods(p, currentScore) {
    const mods = [];
    const recent = p.history.slice(-2).map(x => x.score).concat(currentScore);
    if (recent.length >= 3) {
      const netRise = (recent[2] - recent[0]) >= 15 && recent[2] >= 30;
      if (netRise) mods.push({ label: 'Rising risk trend across recent messages', add: 10 });
      const avg = recent.reduce((s, v) => s + v, 0) / recent.length;
      if (avg >= 40) mods.push({ label: 'Sustained elevated state over recent messages', add: 10 });
    }
    if (p.wasElevated && p.silentAfterElevated) {
      mods.push({ label: 'Previously at-risk member went silent, now back', add: 15 });
    }
    return mods;
  }

  _tierFor(score, floorIdx) {
    const tiers = this.engine.TIERS || [];
    let idx = 0;
    for (let i = 0; i < tiers.length; i++) if (score >= tiers[i].min) idx = i;
    return Math.max(idx, floorIdx);
  }

  _process(msg) {
    const p = this.profile(msg.author);
    const base = this.engine.analyze(msg.text);
    const mods = this._trendMods(p, base.score);

    let score = base.score;
    if (mods.length) {
      score = Math.min(100, score + mods.reduce((s, m) => s + m.add, 0));
      this.stats.trendsFlagged++;
      mods.forEach(m => this.emit('trend', { author: msg.author, label: m.label, add: m.add }));
    }

    const tierIdx = this._tierFor(score, base.tierIdx);
    const tier = (this.engine.TIERS || [])[tierIdx] || base.tier;
    const r = { ...base, score, tier, tierIdx, escalation: tier.actions };

    this.stats.scanned++;
    p.history.push({ ts: msg.ts, score, tier: tier.name });
    if (p.history.length > 20) p.history = p.history.slice(-20);
    p.lastSeen = msg.ts;
    if (tierIdx >= 2) p.wasElevated = true; else if (tierIdx === 0) p.wasElevated = false;
    p.silentAfterElevated = false;

    /* response detection: member wrote again after a check-in */
    if (p.pendingCheckin) {
      this.emit('action', { msg, step: 'Member responded to check-in — watch softening', mode: 'auto' });
      clearTimeout(p.pendingCheckin.timer);
      p.pendingCheckin = null;
    }

    this.emit('scan', { msg, result: r });
    if (tierIdx === 0) { this.emit('action', { msg, step: 'Message published — no risk signals', mode: 'auto' }); this._save(); return; }
    this.stats.escalations++;
    this._enforce(msg, r, p);
    this._save();
  }

  /* ---------- autonomous safety actions ---------- */
  _enforce(msg, r, p) {
    r.escalation.forEach(a => {
      if (a.mode === 'auto') {
        this.emit('action', { msg, step: a.step, mode: 'auto', tier: r.tier.name });
      } else {
        const item = {
          msg, author: msg.author, step: a.step, tier: r.tier.name, score: r.score, queuedAt: Date.now(),
          trend: p.history.slice(-5).map(h => h.score),
          falseAlarms: p.dismissed,
          consent: p.consent,
        };
        this.pendingDispatch.push(item);
        this.emit('dispatch-pending', item);
      }
    });
    if (r.tierIdx >= 1) this._scheduleCheckin(msg, r, p);
    if (r.tierIdx >= 3) this.activeGuard = { author: msg.author, since: Date.now(), tier: r.tier.name, score: r.score };
  }

  /* check-in ladder: gentle → senior counselor → queued phone welfare call */
  _scheduleCheckin(msg, r, p, attempt = 1) {
    const delay = attempt > 1 ? 1000 : (r.tierIdx >= 3 ? 4000 : 9000);
    const timer = setTimeout(() => {
      this.stats.checkinsSent++;
      this.emit('checkin', { author: msg.author, tier: r.tier.name, attempt, text:
        attempt === 1
          ? (r.tierIdx >= 3 ? 'A counselor is with you now — stay in the app, you are not alone.' : 'Just checking in — how are you doing right now?')
          : 'A senior counselor would really like to hear your voice. Can we call you?' });
      if (attempt === 1) {
        p.pendingCheckin = { attempt: 1, timer: setTimeout(() => this._scheduleCheckin(msg, r, p, 2), this.RESPONSE_WINDOW_MS) };
        this._save();
      } else {
        p.pendingCheckin = null;
        this.emit('action', { msg, step: 'No response to two check-ins — phone welfare call queued for staff sign-off', mode: 'confirm', tier: r.tier.name });
        const item = {
          msg, author: msg.author, step: 'Phone welfare call (member unresponsive to check-ins)', tier: r.tier.name, score: r.score, queuedAt: Date.now(),
          trend: p.history.slice(-5).map(h => h.score), falseAlarms: p.dismissed, consent: p.consent,
        };
        this.pendingDispatch.push(item);
        this.emit('dispatch-pending', item);
        this._save();
      }
    }, delay);
    if (attempt === 1) p.pendingCheckin = { attempt: 1, timer };
  }

  /* patrol: at-risk user silent too long → direct welfare chat */
  _patrol() {
    if (!this.activeGuard) return;
    const silentFor = Date.now() - this.activeGuard.since;
    if (silentFor > 30000 && !this.activeGuard.escalated) {
      this.activeGuard.escalated = true;
      const p = this.profile(this.activeGuard.author);
      p.silentAfterElevated = true;
      this.emit('action', { msg: { author: this.activeGuard.author }, step: 'At-risk user silent 30s — opening direct counselor welfare chat', mode: 'auto', tier: this.activeGuard.tier });
      this._save();
    }
  }

  clearGuard(author) {
    if (this.activeGuard && this.activeGuard.author === author) this.activeGuard = null;
    const p = this.profile(author);
    if (p.pendingCheckin) { clearTimeout(p.pendingCheckin.timer); p.pendingCheckin = null; }
    this.emit('action', { msg: { author }, step: 'User confirmed safe — guardian watch closed', mode: 'auto' });
    this._save();
  }

  /* ---------- human-confirmed dispatch ---------- */
  approveDispatch(index) {
    const item = this.pendingDispatch.splice(index, 1)[0];
    if (!item) return null;
    this.stats.dispatchesApproved++;
    const p = this.profile(item.author);
    p.approved++;
    const target = /clinic/i.test(item.step) ? this.engine.nearestClinic('consented area') : { name: 'Emergency services (999/112)' };
    const sent = { ...item, sentTo: target.name, at: Date.now() };
    this.emit('dispatch-sent', sent);
    this._save();
    return sent;
  }
  dismissDispatch(index, reason = 'assessed not needed') {
    const item = this.pendingDispatch.splice(index, 1)[0];
    if (!item) return null;
    this.stats.dispatchesDismissed++;
    const p = this.profile(item.author);
    p.dismissed++;
    if (p.dismissed === 2) this.emit('action', { msg: { author: item.author }, step: 'Pattern note: two alerts dismissed for this member — flagged for review (safety tiers unchanged)', mode: 'auto' });
    this.emit('dispatch-dismissed', { ...item, reason });
    this._save();
    return item;
  }

  /* ---------- audit trail ---------- */
  _record(evt, data) {
    this.log.push({ at: Date.now(), evt, summary: this._summarize(evt, data) });
    if (this.log.length > 500) this.log = this.log.slice(-500);
  }
  _summarize(evt, d) {
    if (evt === 'scan') return `scan "${(d.msg.text || '').slice(0, 60)}…" → ${d.result.score} (${d.result.tier.name})`;
    if (evt === 'trend') return `TREND: ${d.label} (+${d.add}) — ${d.author}`;
    if (evt === 'action') return `${d.tier || 'info'}: ${d.step}`;
    if (evt === 'checkin') return `check-in #${d.attempt || 1} sent to ${d.author} (${d.tier})`;
    if (evt === 'dispatch-pending') return `DISPATCH QUEUED: ${d.step} [${d.tier}]`;
    if (evt === 'dispatch-sent') return `DISPATCH SENT → ${d.sentTo}: ${d.step}`;
    if (evt === 'dispatch-dismissed') return `dispatch dismissed: ${d.step} (${d.reason})`;
    if (evt === 'status') return d.online ? 'guardian online' : 'guardian offline';
    return evt;
  }
}

if (typeof module !== 'undefined') module.exports = TwogereSafetyBot;
