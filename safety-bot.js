/* Twogere Safety Guardian — autonomous background bot (v2)
 * Adds: per-member risk trends, persistent memory, re-engagement loops,
 * false-alarm tracking, watchdog heartbeat, enriched dispatch packages.
 * External dispatch still requires human confirmation.
 */
class TwogereSafetyBot {
  constructor({ engine, persistKey = 'twogere.guardian.state', store, staff } = {}) {
    this.engine = engine;
    this.staff = staff || null; // MoH standards module (verifiedFor/credentialStatus) — optional
    this.persistKey = persistKey;
    this.store = store || this._defaultStore();
    const saved = this.store.load() || {};
    this.profiles = saved.profiles || {};
    this.log = saved.log || [];
    this.stats = Object.assign(
      { scanned: 0, escalations: 0, checkinsSent: 0, dispatchesApproved: 0, dispatchesDismissed: 0, trendsFlagged: 0, contained: 0, pairwatches: 0 },
      saved.stats
    );
    this.queue = [];
    this.pendingDispatch = [];
    this.posts = []; // recent scored community posts with publication verdicts (memory only)
    this.activeGuard = saved.activeGuard || null;
    this.listeners = {};
    this.timer = null;
    this.startedAt = null;
    this.intervalMs = 2000;
    this.lastHeartbeat = 0;
    this.RESPONSE_WINDOW_MS = 20000; // demo scale; production: hours + SMS/phone ladder
    this.FOLLOWUP_MS = 15000;        // demo scale; production: next-day outcome check
    /* Every queue item needs a named owner + response target — an alert queue
       nobody is contracted to clear is itself a safety failure. */
    this.SLA = {
      Watch:            { owner: 'Peer moderator',      targetMin: 240 },
      Elevated:         { owner: 'Duty counselor',      targetMin: 60 },
      High:             { owner: 'On-call clinician',   targetMin: 15 },
      Imminent:         { owner: 'Crisis lead',         targetMin: 5 },
      'Member request': { owner: 'On-call counselor',   targetMin: 10 },
      'Follow-up':      { owner: 'Duty counselor',      targetMin: 720 },
      'Minor welfare':  { owner: 'Duty clinician',      targetMin: 30 },
      'Community safety': { owner: 'Peer moderator',    targetMin: 120 },
    };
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
      emergencyContact: null, safetyPlan: null, engagementPaused: false, isMinor: false,
    };
    return this.profiles[author];
  }

  /* ---------- member-facing services (classifier-independent by design) ---------- */

  /* One-tap "I need a human": never depends on a detection score passing. */
  requestHuman(author, note = '') {
    const p = this.profile(author);
    const sla = this.SLA['Member request'];
    const item = {
      msg: { author }, author, step: 'Member directly asked for a human' + (note ? ` — "${note.slice(0, 140)}"` : ''),
      tier: 'Member request', score: null, queuedAt: Date.now(),
      ...this._resolveOwner(sla.owner), respondBy: Date.now() + sla.targetMin * 60000,
      trend: p.history.slice(-5).map(h => h.score), falseAlarms: p.dismissed,
      consent: p.consent, emergencyContact: p.emergencyContact,
      safetyPlan: !!p.safetyPlan, isMinor: p.isMinor,
    };
    this.pendingDispatch.push(item);
    this.emit('dispatch-pending', item);
    this.emit('action', { msg: { author }, step: 'Request acknowledged — a person is being routed to you now', mode: 'auto' });
    this._save();
    return item;
  }

  /* Stanley-Brown safety plan saved on the member profile (staff can see it exists + content) */
  saveSafetyPlan(author, plan) {
    const p = this.profile(author);
    p.safetyPlan = {
      warningSigns: String(plan.warningSigns || '').slice(0, 2000),
      coping: String(plan.coping || '').slice(0, 2000),
      reasonsForLiving: String(plan.reasonsForLiving || '').slice(0, 2000),
      people: String(plan.people || '').slice(0, 2000),
      professionals: String(plan.professionals || '').slice(0, 2000),
      makeSafe: String(plan.makeSafe || '').slice(0, 2000),
      savedAt: Date.now(),
    };
    this.emit('action', { msg: { author }, step: 'Safety plan saved — 6 steps complete', mode: 'auto' });
    this._save();
    return p.safetyPlan;
  }

  setConsent(author, { location, emergencyContact, contactName, contactPhone } = {}) {
    const p = this.profile(author);
    if (location !== undefined) p.consent.location = !!location;
    if (emergencyContact !== undefined) p.consent.emergencyContact = !!emergencyContact;
    if (contactName) p.emergencyContact = { name: String(contactName).slice(0, 80), phone: String(contactPhone || '').slice(0, 30) };
    this.emit('action', { msg: { author }, step: `Consent updated — location:${p.consent.location ? 'granted' : 'off'}, emergency contact:${p.consent.emergencyContact ? 'on file' : 'off'}`, mode: 'auto' });
    this._save();
    return p.consent;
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
    if (r.isMinor) p.isMinor = true;

    /* Crisis-mode engagement pause: no streaks/reminders while High/Imminent */
    const pause = tierIdx >= 3;
    if (pause !== !!p.engagementPaused) {
      p.engagementPaused = pause;
      this.emit('engagement', { author: msg.author, paused: pause });
      this.emit('action', { msg, step: pause ? 'Engagement features paused (streaks, reminders, nudges) until watch closes' : 'Engagement features resumed', mode: 'auto', tier: tier.name });
    }

    /* response detection: member wrote again after a check-in */
    if (p.pendingCheckin) {
      this.emit('action', { msg, step: 'Member responded to check-in — watch softening', mode: 'auto' });
      clearTimeout(p.pendingCheckin.timer);
      p.pendingCheckin = null;
    }

    /* Outbound screen — reader safety is independent of writer risk. A steady
       member can still publish something that detonates a struggling one. */
    const screen = this.engine.screenOutgoing
      ? this.engine.screenOutgoing(msg.text)
      : { verdict: 'publish', categories: [], matched: [], targetName: null };
    r.screen = screen;
    this.posts.push({ id: msg.id, author: msg.author, text: msg.text, ts: msg.ts, channel: msg.channel,
      verdict: screen.verdict, categories: screen.categories, replyTo: msg.replyTo || null });
    if (this.posts.length > 60) this.posts = this.posts.slice(-60);

    if (screen.verdict !== 'publish') {
      this.stats.contained++;
      this.emit('containment', { msg, screen, level: screen.verdict });
      this._enqueue(this._dispatchItem(msg, r, p,
        screen.verdict === 'hold'
          ? 'Post withheld — method/invitation detail must not reach other vulnerable members. Author supported; offer gentle rephrase.'
          : 'Post blurred in the community feed — glorification/cruelty replaced with a safe notice. Moderator confirms summary.',
        'Community safety'));
      if (screen.categories.includes('peer-attack') && screen.targetName && this.profiles[screen.targetName]) {
        const tgt = screen.targetName;
        const tp = this.profile(tgt);
        const tTierIdx = Math.max(1, this._recentTierIdx(tp));
        this.emit('protect', { author: tgt, from: msg.author });
        this._enqueue(this._dispatchItem(msg,
          { ...r, tier: (this.engine.TIERS || [{ name: 'Watch' }])[tTierIdx] }, tp,
          `Care check-in for ${tgt}: named target of a hurtful post — verify they are okay and mediate`, 'Elevated'));
      }
    }

    /* Mutual-escalation guard: a reply between two struggling members is often
       a spiral, not support ("let's do it together" dynamics). Staff co-pilot. */
    if (msg.replyTo && this.profiles[msg.replyTo]) {
      const other = this.profiles[msg.replyTo];
      const selfHot = p.wasElevated || this._recentTierIdx(p) >= 1;
      const otherHot = other.wasElevated || this._recentTierIdx(other) >= 1;
      if (selfHot && otherHot) {
        this.stats.pairwatches++;
        this.emit('pairwatch', { a: msg.author, b: msg.replyTo });
        this._enqueue(this._dispatchItem(msg, r, p,
          `Mutual-escalation watch: ${msg.author} replied directly to ${msg.replyTo} — both vulnerable. Counselor to co-pilot this thread; do not leave peer-only.`,
          'Elevated'));
      }
    }

    this.emit('scan', { msg, result: r });
    if (tierIdx === 0) {
      this.emit('action', { msg, step: screen.verdict === 'publish'
        ? 'Message published — no risk signals'
        : 'Writer steady, but the post was handled by the PEER-SAFETY screen (see containment)', mode: 'auto' });
      this._save(); return;
    }
    this.stats.escalations++;
    this._enforce(msg, r, p);
    this._save();
  }

  _slaFor(tierName) { return this.SLA[tierName] || this.SLA.Elevated; }

  /* Staffing standard: an escalation may only be handed to a person whose MoH
     credentials check out right now. No verified human for the role → the item
     is visibly UNASSIGNED instead of silently "owned" by a job title. */
  _resolveOwner(roleTitle) {
    if (!this.staff || !this.staff.verifiedFor) return { owner: roleTitle, ownerCred: null, ownerUnverified: false };
    const person = this.staff.verifiedFor(roleTitle);
    if (person) return {
      owner: person.name,
      ownerCred: { regulator: person.regulator, regNumber: person.regNumber, licensedOn: person.licensedOn, trainings: person.trainings },
      ownerUnverified: false,
    };
    return { owner: `UNASSIGNED — no current-credential ${roleTitle} on roster`, ownerCred: null, ownerUnverified: true };
  }

  _recentTierIdx(p) {
    let idx = 0;
    (p.history || []).slice(-3).forEach(h => {
      const i = (this.engine.TIERS || []).findIndex(t => t.name === h.tier);
      if (i > idx) idx = i;
    });
    return idx;
  }

  /* What the community feed shows a given viewer: held posts never appear,
     masked posts appear only as safe notices, and members who are themselves
     fragile are shielded from anything even adjacent to their risk. */
  feedFor(viewer) {
    const vp = viewer && this.profiles[viewer];
    const vulnerable = !!vp && (vp.wasElevated || vp.engagementPaused || this._recentTierIdx(vp) >= 2);
    const SAFE = '[A member is going through a hard moment. Details are withheld for community safety — if this affects you, the one-tap help button reaches a real person.]';
    return this.posts.slice(-30).reverse().map(post => {
      if (post.verdict === 'hold') return null;
      if (post.verdict === 'mask') return { ...post, text: SAFE, masked: true };
      if (vulnerable && post.categories.length) return { ...post, author: 'a member', text: SAFE, masked: true };
      return post;
    }).filter(Boolean);
  }

  _dispatchItem(msg, r, p, step, key) {
    const sla = this.SLA[key] || this._slaFor(r.tier.name);
    return {
      msg, author: msg.author, step, tier: key || r.tier.name, score: r.score, queuedAt: Date.now(),
      ...this._resolveOwner(sla.owner), respondBy: Date.now() + sla.targetMin * 60000,
      trend: p.history.slice(-5).map(h => h.score),
      falseAlarms: p.dismissed,
      consent: p.consent,
      emergencyContact: p.emergencyContact,
      safetyPlan: !!p.safetyPlan,
      isMinor: p.isMinor,
      clinical: r.clinical || [],
    };
  }

  _enqueue(item) {
    this.pendingDispatch.push(item);
    this.emit('dispatch-pending', item);
  }

  /* ---------- autonomous safety actions ---------- */
  _enforce(msg, r, p) {
    r.escalation.forEach(a => {
      if (a.mode === 'auto') {
        this.emit('action', { msg, step: a.step, mode: 'auto', tier: r.tier.name });
      } else {
        this._enqueue(this._dispatchItem(msg, r, p, a.step));
      }
    });

    /* clinical categories → named referral so breadcrumbs can't die in a queue */
    (r.clinical || []).forEach(cat => {
      const step = { 'eating-disorder': 'Medical referral: eating-disorder picture detected (highest mortality of any psychiatric condition)',
        'mania-psychosis': 'Clinical referral: possible mania/psychosis — early-intervention pathway',
        'substance': 'Counselor referral: substance-safety review',
        'abuse': 'Safeguarding review: abuse/unsafe-home disclosure' }[cat] || `Clinical review: ${cat}`;
      this._enqueue(this._dispatchItem(msg, r, p, step, r.tier.name));
    });

    /* minor detected at elevated risk → guardian/school welfare path, human decides */
    if (r.isMinor && r.tierIdx >= 2) {
      this._enqueue(this._dispatchItem(msg, r, p, 'Minor detected at risk — guardian/school welfare notification (duty clinician decides)', 'Minor welfare'));
    }

    /* safety plan offer (Stanley-Brown): the evidence-based thing to DO besides escalating */
    if (r.tierIdx >= 1 && !p.safetyPlan) {
      this.emit('action', { msg, step: 'Safety plan offered to member (warning signs → coping → reasons for living → contacts → professional help → means safety)', mode: 'auto', tier: r.tier.name });
    }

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
        this._enqueue(this._dispatchItem(msg, r, p, 'Phone welfare call (member unresponsive to check-ins)'));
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
    if (p.engagementPaused) {
      p.engagementPaused = false;
      this.emit('engagement', { author, paused: false });
    }
    this.emit('action', { msg: { author }, step: 'User confirmed safe — guardian watch closed, engagement resumed', mode: 'auto' });
    this._save();
  }

  /* ---------- member rights: erasure & access ---------- */

  /* "Forget me": purge every trace of a member from memory AND persisted state.
     Audit entries about safety actions stay only as anonymised residue, because
     an incident record that names nobody is still a valid accountability trail. */
  forget(author) {
    if (!this.profiles[author]) return false;
    delete this.profiles[author];
    this.pendingDispatch = this.pendingDispatch.filter(d => d.author !== author);
    this.posts = this.posts.filter(x => x.author !== author && x.replyTo !== author);
    this.log = this.log.filter(e => !(e.summary || '').includes(author));
    if (this.activeGuard && this.activeGuard.author === author) this.activeGuard = null;
    for (const id in this._followupTimers || {}) {
      if (id === author) clearTimeout(this._followupTimers[id]);
    }
    this.emit('action', { msg: { author: 'system' }, step: `Erasure completed — all guardian records for "${author}" deleted`, mode: 'auto' });
    this._save();
    return true;
  }

  /* Data-access export: exactly what the guardian holds about a member. */
  exportMember(author) {
    const p = this.profiles[author];
    if (!p) return null;
    return {
      author,
      riskHistory: p.history,
      counters: { approved: p.approved, dismissed: p.dismissed },
      consent: p.consent,
      emergencyContact: p.emergencyContact,
      safetyPlan: p.safetyPlan,
      engagementPaused: !!p.engagementPaused,
      communityPosts: this.posts.filter(x => x.author === author).map(({ text, ...rest }) => ({ content: text, ...rest })),
      relatedAuditEntries: this.log.filter(e => (e.summary || '').includes(author)),
      exportedAt: Date.now(),
    };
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
    /* Post-escalation outcome check — a handoff isn't done until confirmed reached */
    clearTimeout(this._followupTimers?.[item.author]);
    (this._followupTimers ||= {})[item.author] = setTimeout(() => {
      const sla = this.SLA['Follow-up'];
      this._enqueue({
        msg: { author: item.author }, author: item.author,
        step: `Outcome check: dispatch "${item.step}" sent ${new Date(sent.at).toLocaleTimeString()} — confirm the member was actually reached`,
        tier: 'Follow-up', score: item.score, queuedAt: Date.now(),
        ...this._resolveOwner(sla.owner), respondBy: Date.now() + sla.targetMin * 60000,
        trend: p.history.slice(-5).map(h => h.score), falseAlarms: p.dismissed,
        consent: p.consent, emergencyContact: p.emergencyContact, safetyPlan: !!p.safetyPlan,
        isMinor: p.isMinor, clinical: [],
      });
      this.emit('followup', { author: item.author, sentStep: item.step });
      this._save();
    }, this.FOLLOWUP_MS);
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

  /* ---------- audit trail (data-minimised) ---------- */

  /* One-way short reference for a message: proves WHICH message a log line is
     about without storing WHAT it said. Crisis text must not outlive its use. */
  _ref(str) {
    let h = 0x811c9dc5;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  _record(evt, data) {
    this.log.push({ at: Date.now(), evt, summary: this._summarize(evt, data) });
    if (this.log.length > 500) this.log = this.log.slice(-500);
  }
  _summarize(evt, d) {
    if (evt === 'scan') return `scan [msg ${this._ref(d.msg.text)}] by ${d.msg.author} → ${d.result.score} (${d.result.tier.name})`;
    if (evt === 'trend') return `TREND: ${d.label} (+${d.add}) — ${d.author}`;
    if (evt === 'action') return `${d.tier || 'info'}: ${d.step}`;
    if (evt === 'checkin') return `check-in #${d.attempt || 1} sent to ${d.author} (${d.tier})`;
    if (evt === 'dispatch-pending') return `DISPATCH QUEUED: ${d.step} [${d.tier}] → owner ${d.owner || 'unassigned'}${!d.owner && d.tier !== 'Member request' ? ' ⚠ NO OWNER' : ''}`;
    if (evt === 'dispatch-sent') return `DISPATCH SENT → ${d.sentTo}: ${d.step}`;
    if (evt === 'dispatch-dismissed') return `dispatch dismissed: ${d.step} (${d.reason})`;
    if (evt === 'engagement') return `${d.author}: engagement ${d.paused ? 'PAUSED (crisis mode)' : 'resumed'}`;
    if (evt === 'containment') return `PEER-SAFETY: ${d.level.toUpperCase()} [msg ${this._ref(d.msg.text)}] by ${d.msg.author} — ${d.screen.categories.join(', ')}`;
    if (evt === 'pairwatch') return `PAIR WATCH: ${d.a} ↔ ${d.b} — two vulnerable members in direct contact`;
    if (evt === 'protect') return `PEER-SAFETY: care check-in queued for ${d.author} (hurt by post from ${d.from})`;
    if (evt === 'followup') return `OUTCOME CHECK opened for ${d.author} — dispatch not yet confirmed reached`;
    if (evt === 'status') return d.online ? 'guardian online' : 'guardian offline';
    return evt;
  }
}

if (typeof module !== 'undefined') module.exports = TwogereSafetyBot;
