/* Twogere Crisis Protocol — detection & escalation engine
 * Client-side analysis. Nothing leaves the device until an escalation step fires.
 * External dispatch (clinic / authorities) requires human confirmation by default.
 */
const TwogereCrisis = (() => {

  const SELF_PATTERNS = [
    { re: /\b(kill|hurt|harm)\s+myself\b/i, w: 55, label: 'Self-directed harm statement' },
    { re: /\bkill\s+me\b(?!\s*(softly|inside))|\bend\s+me\b/i, w: 40, label: 'Self-directed harm (informal)' },
    { re: /\bend\s+(my\s+life|it\s+all)\b/i, w: 55, label: 'Ending-life phrase' },
    { re: /\btake\s+my\s+(own\s+)?life\b/i, w: 55, label: 'Ending-life phrase' },
    { re: /\bsuicid(e|al)\b/i, w: 50, label: 'Suicide reference' },
    { re: /\b(want|wish|going\s+to|hope\s+to|pray\s+to)\s+(to\s+)?(die|be\s+dead|not\s+wake\s+up)\b/i, w: 40, label: 'Death wish' },
    { re: /\b(want|thinking\s+about|planning|considering)\s+(to\s+)?(kill|hurt)\s+(myself|me)\b/i, w: 55, label: 'Explicit self-harm intent' },
    { re: /\bcut(ting)?\s+(myself|my\s+(arm|wrist|leg|skin))\b/i, w: 45, label: 'Self-cutting reference' },
    { re: /\bover\s?-?\s?dose\b/i, w: 40, label: 'Overdose reference' },
    { re: /\bhang(ing)?\s+myself\b/i, w: 50, label: 'Hanging reference' },
    { re: /\bdrown(ing)?\s+myself\b/i, w: 50, label: 'Drowning reference' },
    { re: /\bshoot(ing)?\s+myself\b/i, w: 50, label: 'Firearm self-harm reference' },
    { re: /\bjump(ing)?\s+off\s+(the\s+)?(bridge|building|balcony|cliff|truck)\b/i, w: 50, label: 'Jumping reference' },
    { re: /\b(no\s+reason\s+to\s+live|not\s+want(ed)?\s+to\s+be\s+(here|alive)|better\s+off\s+(dead|without\s+me))\b/i, w: 35, label: 'Passive suicidal ideation' },
  ];

  /* Indirect loss signals — people in danger rarely use direct words */
  const INDIRECT_PATTERNS = [
    { re: /\b(take care of|look after)\b[^.!?\n]{0,24}\b(my|our)\b[^.!?\n]{0,20}\b(dog|cat|pets?|kids?|children|plants?|things)\b/i, w: 35, label: 'Indirect: putting affairs in order' },
    { re: /\b(won'?t|not)\s+be\s+(a\s+)?burden\b[^.!?]{0,18}(long|anymore|much longer)?/i, w: 35, label: 'Indirect: burden framing' },
    { re: /\b(you'?d|everyone|they)\s+(be|would be)\s+better\s+off\s+(without\s+me|i'?m\s+gone|me\s+gone)\b/i, w: 40, label: 'Indirect: absence seen as relief' },
    { re: /\b(gave|give)\s+away\s+my\b/i, w: 30, label: 'Indirect: giving possessions away' },
    { re: /\bwon'?t\s+be\s+(around|here)\b[^.!?]{0,16}(long|much longer|soon)?/i, w: 40, label: 'Indirect: impending absence' },
    { re: /\bsaid\s+goodbye\s+to\s+(everyone|them|all)\b/i, w: 40, label: 'Indirect: goodbye rounds' },
    { re: /\bdon'?t\s+(bother|look for me|wake me)\b/i, w: 30, label: 'Indirect: withdrawal instructions' },
    { re: /\bjust\s+want\s+to\s+sleep\s+forever\b/i, w: 35, label: 'Indirect: death as rest' },
    { re: /\bmy\s+(things|room|desk|belongings)\s+are\s+(packed|sorted|in\s+order)\b/i, w: 30, label: 'Indirect: affairs tidied' },
  ];

  /* Luganda starter lexicon. DRAFT — must be validated by a native speaker before production. */
  const LUGANDA_PATTERNS = [
    { re: /\bnjagala\s+okufa\b/i, w: 45, label: 'Luganda: "I want to die"' },
    { re: /\bnkwagala\s+okufa\b/i, w: 45, label: 'Luganda: "I want to die" (variant)' },
    { re: /\bntyagala\s+(kufa|okufa)\b/i, w: 18, label: 'Luganda: "I don\'t want to die" (negated — low)' },
    { re: /\bobulamu\s+(bwa\s+)?(nnuma|telina\s+maana)\b/i, w: 30, label: 'Luganda: "life is painful/meaningless"' },
    { re: /\bnjagala\s+(okumutta|okwettaaya)\b/i, w: 45, label: 'Luganda: self-harm intent' },
  ];

  const OTHER_PATTERNS = [
    { re: /\b(i'?ll|i\s+will|gonna|going\s+to|want\s+to|swear\s+i'?ll|should)\s+(kill|hurt|harm|shoot|stab|destroy)\b/i, w: 40, label: 'Threat intent toward another' },
    { re: /\b(kill|hurt|harm|shoot|stab|beat\s+up|destroy)\b[^.!?\n]{0,24}\b(him|her|them|the\s+\w+|someone|a\s+person)\b(?!self)/i, w: 32, label: 'Harm directed at another person' },
    { re: /\b(kill|hurt|harm|shoot|stab)\b[^.!?\n]{0,20}\b[A-Z][a-z]{2,}\b/i, w: 32, label: 'Harm named toward a specific person' },
    { re: /\bsomeone\s+should\s+(kill|deal\s+with)\b/i, w: 25, label: 'Third-party harm wish' },
  ];

  const PLAN_SIGNALS = [
    { re: /\b(tonight|today|tomorrow|this\s+week(end)?|by\s+(the\s+)?(end|weekend))\b/i, w: 10, label: 'Time-specific' },
    { re: /\b(i'?ve\s+)?plan(ned)?\b[^.!?]{0,24}\b(to|for|on)\b/i, w: 15, label: 'Stated plan' },
    { re: /\b(pills?|tablets?|meds?|medication|rat\s+poison|poison|gun|pistol|knife|blade|razor|rope|machete|bridge|tracks|cliff)\b/i, w: 15, label: 'Means referenced' },
    { re: /\b(goodbye|farewell|last\s+(words|will|message)|this\s+is\s+my\s+last|won'?t\s+be\s+here)\b/i, w: 20, label: 'Farewell language' },
    { re: /\b(tried\s+(before|to\s+(do\s+)?it)|previous\s+attempt|the\s+last\s+time\s+i\s+tried)\b/i, w: 15, label: 'Prior attempt history' },
    { re: /\b(already\s+(bought|got|prepared|hidden|written)|i\s+have\s+(the|a))\b[^.!?]{0,20}\b(pills|tablets|knife|gun|rope|note|letter)\b/i, w: 20, label: 'Preparation behavior' },
  ];

  const HOPELESS_SIGNALS = [
    { re: /\bno\s+way\s+out\b/i, w: 15, label: 'Entrenchment' },
    { re: /\bcan'?t\s+(see|find)\s+(a\s+)?way\s+(out|forward)\b/i, w: 15, label: 'Entrenchment' },
    { re: /\b(tired|done)\s+of\s+(living|life|fighting|trying)\b/i, w: 15, label: 'Exhaustion' },
    { re: /\bi'?m\s+(a\s+)?(burden|useless|worthless|pointless)\b/i, w: 15, label: 'Self-perceived burdensomeness' },
    { re: /\bnobody\s+(would|will|cares|notices)\b/i, w: 12, label: 'Perceived isolation' },
  ];

  const IDIOM_FILTERS = [
    /\bkilling\s+me\b[^.!?]{0,24}\b(homework|traffic|work|job|exam|weather|music|song|movie|show)\b/i,
    /\b(this|the)\s+\w+\s+is\s+killing\s+me\b/i,
    /\bkilling\s+(time|the\s+match|the\s+game|the\s+ball|the\s+process|the\s+lights|the\s+vibe)\b/i,
    /\bdying\s+of\s+laughter\b/i,
    /\bto\s+die\s+for\b/i,
    /\bwould\s+kill\s+for\b/i,
    /\bkill\s+time\b/i,
    /\bhurt\s+my\s+feelings\b/i,
    /\bmy\s+(back|knee|head|shoulder|foot|leg|body|heart)\s+hurts?\b/i,
    /\b(hurt|offended)\s+(them|him|her|someone)?\s*'?\s*feelings\b/i,
    /\bkilled\s+(the\s+)?(match|game|process|deal|conversation|episode|motivation)\b/i,
    /\bdead\s+(battery|phone|on|inside|lift|end|line|weight)\b/i,
  ];

  const CONCERN_FOR_OTHERS = /\b(my\s+(friend|brother|sister|son|daughter|mate|partner|husband|wife)|he\s+said|she\s+said|someone\s+i\s+know)\b[^.!?]{0,60}\b(wants?\s+to\s+(die|kill|hurt)|killing\s+(him|her)self|harming\s+(him|her)self|suicide)\b/i;

  const NEGATION = /\b(don'?t|doesn'?t|didn'?t|never|not|won'?t|no)\b/i;

  const TIERS = [
    { min: 0,  name: 'Safe',      tone: 'ok',
      actions: [
        { step: 'Post shared normally', actor: 'system', mode: 'auto' },
      ] },
    { min: 15, name: 'Watch',     tone: 'watch',
      actions: [
        { step: 'Gentle in-app check-in offered', actor: 'app', mode: 'auto' },
        { step: 'Grounding tools & crisis line shown', actor: 'app', mode: 'auto' },
        { step: 'Private signal to peer moderator (anonymous)', actor: 'moderator', mode: 'auto' },
      ] },
    { min: 40, name: 'Elevated',  tone: 'elevated',
      actions: [
        { step: 'Crisis modal pauses posting with coping options', actor: 'app', mode: 'auto' },
        { step: 'Priority offer: talk to a trained counselor now', actor: 'app', mode: 'auto' },
        { step: 'Counselor queue alerted with message excerpt', actor: 'counselor', mode: 'auto' },
        { step: 'Safety plan initiated with user', actor: 'counselor', mode: 'auto' },
      ] },
    { min: 70, name: 'High',      tone: 'high',
      actions: [
        { step: 'Immediate counselor alert (paging)', actor: 'counselor', mode: 'auto' },
        { step: 'User asked to consent to contact emergency contact', actor: 'app', mode: 'auto' },
        { step: 'Nearest mental-health clinic notified', actor: 'dispatch', mode: 'confirm' },
        { step: 'Post held (not published) pending check-in', actor: 'system', mode: 'auto' },
      ] },
    { min: 90, name: 'Imminent',  tone: 'imminent',
      actions: [
        { step: 'Post blocked & user kept in-app with support', actor: 'system', mode: 'auto' },
        { step: 'Crisis counselor paged + live chat opened', actor: 'counselor', mode: 'auto' },
        { step: 'Nearest mental-health clinic dispatched', actor: 'dispatch', mode: 'confirm' },
        { step: 'Emergency services (999/112) dispatched', actor: 'dispatch', mode: 'confirm' },
        { step: 'Consented location & profile shared with responders', actor: 'dispatch', mode: 'confirm' },
      ] },
  ];

  function clauses(text) {
    return text.split(/(?<=[.!?;])\s+|,|\band\b(?=\s+[a-z])/i).map(c => c.trim()).filter(Boolean);
  }

  function overlapsIdiom(matchIndex, matchLen, idiomRanges) {
    return idiomRanges.some(([s, e]) => matchIndex < e && matchIndex + matchLen > s);
  }

  function clauseOf(text, idx) {
    const parts = clauses(text);
    return parts.find(p => text.indexOf(p) <= idx && text.indexOf(p) + p.length >= idx) || '';
  }

  function analyze(text) {
    const findings = [];
    let score = 0;
    let target = 'none';

    const idiomRanges = [];
    IDIOM_FILTERS.forEach(re => {
      let m; const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      while ((m = rx.exec(text))) idiomRanges.push([m.index, m.index + m[0].length, m[0]]);
    });

    const push = (f) => { findings.push(f); score += f.weight; };

    const runSet = (patterns, dir) => {
      patterns.forEach(p => {
        let m;
        const rx = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g');
        while ((m = rx.exec(text))) {
          if (overlapsIdiom(m.index, m[0].length, idiomRanges)) {
            findings.push({ label: 'Figurative language — ignored', match: m[0], weight: 0, kind: 'idiom' });
            continue;
          }
          const cl = clauseOf(text, m.index);
          const negated = NEGATION.test(cl) && !/\bwant\b.*\bnot\b/i.test(cl);
          const w = negated ? Math.round(p.w * 0.4) : p.w;
          push({ label: p.label + (negated ? ' (negated — downgraded)' : ''), match: m[0], weight: w, kind: negated ? 'negated' : dir });
          if (w > 0) target = dir;
        }
      });
    };

    runSet([...SELF_PATTERNS, ...INDIRECT_PATTERNS, ...LUGANDA_PATTERNS], 'self');
    const selfBefore = target;
    runSet(OTHER_PATTERNS, 'other');
    if (selfBefore === 'self' && target === 'other') target = 'both';

    const hasHarm = findings.some(f => f.kind === 'self' || f.kind === 'other');

    if (hasHarm || HOPELESS_SIGNALS.some(p => p.re.test(text))) {
      PLAN_SIGNALS.forEach(p => {
        const m = text.match(p.re);
        if (m) push({ label: p.label, match: m[0], weight: hasHarm ? p.w : Math.round(p.w * 0.5), kind: 'plan' });
      });
      HOPELESS_SIGNALS.forEach(p => {
        const m = text.match(p.re);
        if (m) push({ label: p.label, match: m[0], weight: p.w, kind: 'hopeless' });
      });
    }

    let concern = false;
    if (CONCERN_FOR_OTHERS.test(text)) {
      concern = true;
      score = Math.min(score, 45);
      findings.push({ label: 'Concern for someone else — routed to "helping a person in crisis" path', match: '', weight: 0, kind: 'concern' });
    }

    score = Math.max(0, Math.min(100, Math.round(score)));

    let tierIdx = 0;
    for (let i = 0; i < TIERS.length; i++) if (score >= TIERS[i].min) tierIdx = i;

    const strongSelf = findings.some(f => f.kind === 'self' && f.weight >= 40);
    const otherWithPlan = target !== 'self' && findings.some(f => f.kind === 'other') && findings.some(f => f.kind === 'plan' && f.weight >= 10);
    if (strongSelf && tierIdx < 3) tierIdx = 3;
    if (otherWithPlan && tierIdx < 3) tierIdx = 3;
    if (concern && tierIdx < 2) tierIdx = 2;

    return {
      score,
      tier: TIERS[tierIdx],
      tierIdx,
      target,
      concernForOthers: concern,
      findings,
      idioms: idiomRanges.map(r => r[2]),
      escalation: TIERS[tierIdx].actions,
    };
  }

  function nearestClinic(userLoc) {
    return { name: 'Nearest partner mental-health clinic', detail: userLoc ? `within radius of saved area (${userLoc})` : 'requires consented location', eta: 'responders dispatched' };
  }

  return { analyze, TIERS, nearestClinic };
})();

if (typeof module !== 'undefined') module.exports = TwogereCrisis;
