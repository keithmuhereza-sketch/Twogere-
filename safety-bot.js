/* Twogere Safety Guardian — autonomous background bot
 * Runs independently of any page view: polls a message stream, scores each
 * message with the crisis engine, and executes tiered safety actions.
 * External dispatch is queued for human confirmation, never silent.
 */
class TwogereSafetyBot {
  constructor({ engine, persistKey = 'twogere.guardian.log' } = {}) {
    this.engine = engine;
    this.persistKey = persistKey;
    this.queue = [];
    this.log = this._load();
    this.stats = { scanned: 0, escalations: 0, checkinsSent: 0, dispatchesApproved: 0 };
    this.activeGuard = null;
    this.pendingDispatch = [];
    this.listeners = {};
    this.timer = null;
    this.startedAt = null;
  }

  /* ---------- event bus ---------- */
  on(evt, cb) { (this.listeners[evt] ||= []).push(cb); return this; }
  emit(evt, data) {
    (this.listeners[evt] || []).forEach(cb => cb(data));
    if (evt !== 'tick') this._record(evt, data);
  }

  /* ---------- lifecycle ---------- */
  start(intervalMs = 2000) {
    if (this.timer) return;
    this.startedAt = Date.now();
    this.emit('status', { online: true });
    this.timer = setInterval(() => this._tick(), intervalMs);
  }
  stop() {
    clearInterval(this.timer); this.timer = null;
    this.emit('status', { online: false });
  }
  get running() { return !!this.timer; }

  /* ---------- intake ---------- */
  submit(msg) {
    this.queue.push({ id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), ts: Date.now(), channel: 'community', ...msg });
  }

  /* ---------- heartbeat ---------- */
  _tick() {
    const batch = this.queue.splice(0, this.queue.length);
    batch.forEach(m => this._process(m));
    this._patrol();
    this.emit('tick', { queue: this.queue.length, stats: this.stats });
  }

  _process(msg) {
    const r = this.engine.analyze(msg.text);
    this.stats.scanned++;
    this.emit('scan', { msg, result: r });
    if (r.tierIdx === 0) { this.emit('action', { msg, step: 'Message published — no risk signals', mode: 'auto' }); return; }
    this.stats.escalations++;
    this._enforce(msg, r);
  }

  /* ---------- autonomous safety actions ---------- */
  _enforce(msg, r) {
    const tier = r.tier.name;
    r.escalation.forEach(a => {
      if (a.mode === 'auto') {
        this.emit('action', { msg, step: a.step, mode: 'auto', tier });
      } else {
        const item = { msg, author: msg.author, step: a.step, tier, score: r.score, queuedAt: Date.now() };
        this.pendingDispatch.push(item);
        this.emit('dispatch-pending', item);
      }
    });
    if (r.tierIdx >= 1) this._scheduleCheckin(msg, r);
    if (r.tierIdx >= 3) this.activeGuard = { author: msg.author, since: Date.now(), tier, score: r.score };
  }

  /* proactive welfare patrol: follow up on at-risk users until they respond */
  _scheduleCheckin(msg, r) {
    const delay = r.tierIdx >= 3 ? 4000 : 9000;
    setTimeout(() => {
      this.stats.checkinsSent++;
      this.emit('checkin', { author: msg.author, tier: r.tier.name, text:
        r.tierIdx >= 3
          ? 'A counselor is with you now — stay in the app, you are not alone.'
          : 'Just checking in — how are you doing right now?' });
    }, delay);
  }

  /* periodic patrol: if an active guard goes silent, escalate care */
  _patrol() {
    if (!this.activeGuard) return;
    const silentFor = Date.now() - this.activeGuard.since;
    if (silentFor > 30000 && !this.activeGuard.escalated) {
      this.activeGuard.escalated = true;
      this.emit('action', { msg: { author: this.activeGuard.author }, step: 'At-risk user silent 30s — opening direct counselor welfare chat', mode: 'auto', tier: this.activeGuard.tier });
    }
  }

  clearGuard(author) {
    if (this.activeGuard && this.activeGuard.author === author) this.activeGuard = null;
    this.emit('action', { msg: { author }, step: 'User confirmed safe — guardian watch closed', mode: 'auto' });
  }

  /* ---------- human-confirmed dispatch ---------- */
  approveDispatch(index) {
    const item = this.pendingDispatch.splice(index, 1)[0];
    if (!item) return null;
    this.stats.dispatchesApproved++;
    const target = /clinic/i.test(item.step) ? this.engine.nearestClinic('consented area') : { name: 'Emergency services (999/112)' };
    const sent = { ...item, sentTo: target.name, at: Date.now() };
    this.emit('dispatch-sent', sent);
    return sent;
  }
  dismissDispatch(index, reason = 'assessed not needed') {
    const item = this.pendingDispatch.splice(index, 1)[0];
    if (item) this.emit('dispatch-dismissed', { ...item, reason });
    return item;
  }

  /* ---------- audit trail ---------- */
  _record(evt, data) {
    this.log.push({ at: Date.now(), evt, summary: this._summarize(evt, data) });
    if (this.log.length > 500) this.log = this.log.slice(-500);
    try { localStorage.setItem(this.persistKey, JSON.stringify(this.log.slice(-200))); } catch (e) {}
  }
  _summarize(evt, d) {
    if (evt === 'scan') return `scan "${(d.msg.text || '').slice(0, 60)}…" → ${d.result.score} (${d.result.tier.name})`;
    if (evt === 'action') return `${d.tier || 'info'}: ${d.step}`;
    if (evt === 'checkin') return `check-in sent to ${d.author} (${d.tier})`;
    if (evt === 'dispatch-pending') return `DISPATCH QUEUED: ${d.step} [${d.tier}]`;
    if (evt === 'dispatch-sent') return `DISPATCH SENT → ${d.sentTo}: ${d.step}`;
    if (evt === 'dispatch-dismissed') return `dispatch dismissed: ${d.step} (${d.reason})`;
    if (evt === 'status') return d.online ? 'guardian online' : 'guardian offline';
    return evt;
  }
  _load() {
    try { return JSON.parse(localStorage.getItem(this.persistKey)) || []; } catch (e) { return []; }
  }
}
