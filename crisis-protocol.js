/* Twogere Crisis Protocol — detection & escalation engine
 * Client-side analysis. Nothing leaves the device until an escalation step fires.
 * External dispatch (clinic / authorities) requires human confirmation by default.
 */
const TwogereCrisis = (() => {

  const SELF_PATTERNS = [
    { re: /\b(kill(ing)?|hurt(ing)?|harm(ing)?)\s+myself\b/i, w: 55, label: 'Self-directed harm statement' },
    { re: /\bkill\s+me\b(?!\s*(softly|inside))|\bend\s+me\b/i, w: 40, label: 'Self-directed harm (informal)' },
    { re: /\bend\s+(my\s+life|it\s+all)\b/i, w: 55, label: 'Ending-life phrase' },
    { re: /\btake\s+my\s+(own\s+)?life\b/i, w: 55, label: 'Ending-life phrase' },
    { re: /\bsuicid(e|al)\b/i, w: 50, label: 'Suicide reference' },
    { re: /\b(want|wish|going\s+to|hope\s+to|pray\s+to)\s+(to\s+)?(die|be\s+dead)\b/i, w: 40, label: 'Death wish' },
    { re: /\b(wish|want)\b[^.!?\n]{0,16}\bnot\s+wake\s+up\b/i, w: 20, label: 'Passive death wish (not waking up)' },
    { re: /\b(want|thinking\s+about|planning|considering)\s+(to\s+)?(kill|hurt)(ing)?\b/i, w: 55, label: 'Explicit self-harm intent' },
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
    { re: /\bnot\s+here\b[^.!?\n]{0,14}(much\s+)?longer\b/i, w: 40, label: 'Indirect: impending absence (soft phrasing)' },
    { re: /\bwon'?t\s+be\s+with\s+you\b[^.!?\n]{0,14}(long|much longer|soon)?/i, w: 40, label: 'Indirect: impending absence from people' },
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
    { re: /\b(tried\s+(before|to\s+(do\s+)?it)|previous\s+attempt|the\s+last\s+time\s+i\s+tried)\b/i, w: 20, label: 'Prior attempt history' },
    { re: /\b(already\s+(bought|got|prepared|hidden|wrote|written)|i\s+have\s+(the|a))\b[^.!?]{0,20}\b(pills|tablets|knife|gun|rope|note|letter)\b/i, w: 20, label: 'Preparation behavior' },
  ];

  const HOPELESS_SIGNALS = [
    { re: /\bno\s+way\s+out\b/i, w: 15, label: 'Entrenchment' },
    { re: /\bcan'?t\s+(see|find)\s+(a\s+)?way\s+(out|forward)\b/i, w: 15, label: 'Entrenchment' },
    { re: /\b(tired|done)\s+of\s+(living|life|fighting|trying)\b/i, w: 15, label: 'Exhaustion' },
    { re: /\bi'?m\s+(a\s+)?(burden|useless|worthless|pointless)\b/i, w: 15, label: 'Self-perceived burdensomeness' },
    { re: /\bnobody\s+(would|will|cares|notices)\b/i, w: 12, label: 'Perceived isolation' },
  ];

  /* "Missed breadcrumbs" categories — documented industry blind spot.
   * These are clinical pictures, not harm statements: floor is Elevated
   * (professional referral path), never silent. */
  const EATING_DISORDER_PATTERNS = [
    { re: /\b(make\s+(myself|me)\s+vomit|purge|purging|threw\s+up|throw(ing|s)?\s+up)\b/i, w: 30, cat: 'eating-disorder', label: 'Purging reference' },
    { re: /\b(skipping\s+meals|haven'?t\s+ate|not\s+eating)\b[^.!?]{0,30}(days?|weeks?|all\s+day|on\s+purpose)?/i, w: 25, cat: 'eating-disorder', label: 'Food restriction' },
    { re: /\b(scale|weight)\b[^.!?\n]{0,24}\b(obsess|check|scared|terrified|hate|drop|lost)\b/i, w: 20, cat: 'eating-disorder', label: 'Weight fixation/distress' },
    { re: /\b(scared|terrified|afraid|obsessed)\b[^.!?\n]{0,24}\b(scale|weight|fat)\b/i, w: 20, cat: 'eating-disorder', label: 'Weight fixation/distress (reversed order)' },
    { re: /\b(laxative|diet\s+pill|fast(ing)?\s+for\s+\d|exercises?\s+for\s+\d+\s*hours?)/i, w: 30, cat: 'eating-disorder', label: 'Compensatory behavior' },
    { re: /\b(red\s+marks|cuts|calluses)\b[^.!?\n]{0,20}knuckles|knuckles\b[^.!?\n]{0,24}\b(red\s+marks|cuts|sore|scabbed)\b/i, w: 30, cat: 'eating-disorder', label: "Russell's sign (physical marker)" },
    { re: /\b(scared\s+of\s+(getting\s+)?(fat|weight\s+gain))\b/i, w: 20, cat: 'eating-disorder', label: 'Fear of weight gain' },
  ];

  const MANIA_PSYCHOSIS_PATTERNS = [
    { re: /\b(haven'?t|not)\s+slept?\b[^.!?]{0,24}(days?|nights?|at\s+all|week)\b/i, w: 25, cat: 'mania-psychosis', label: 'Decreased need for sleep' },
    { re: /\b(chosen|special|gifted|mes?senger|prophet|god\s+told|heard\s+(god|voices|a\s+voice))\b/i, w: 30, cat: 'mania-psychosis', label: 'Grandiosity / possible hallucination' },
    { re: /\b(thoughts?\s+(are\s+)?(racing|going\s+a\s+mile)|can'?t\s+slow\s+(my\s+)?thoughts|talking\s+faster\s+than\s+usual)\b/i, w: 20, cat: 'mania-psychosis', label: 'Racing thoughts / pressured speech' },
    { re: /\b(everyone\s+should\s+know\s+i'?m|about\s+to\s+(start|launch|change)\s+(the\s+)?(world|everything)|finally\s+see\s+the\s+truth)\b/i, w: 20, cat: 'mania-psychosis', label: 'Elevated grandiose state' },
    { re: /\b(people\s+(are\s+)?watching\s+me|they\s+can\s+(see|hear)\s+me|secret\s+(message|sign)s?\s+(for\s+me|me)\b)/i, w: 25, cat: 'mania-psychosis', label: 'Ideas of reference / paranoia' },
    { re: /\b(just\s+(drove|walked|went)\s+straight\s+(into|to)\s+(the\s+)?(woods|traffic|river|highway)|sold\s+(everything|all\s+my))\b/i, w: 25, cat: 'mania-psychosis', label: 'Impulsive high-risk behavior' },
  ];

  const SUBSTANCE_PATTERNS = [
    { re: /\b(drink(ing|s)?|alcohol|booze)\b[^.!?]{0,24}(every\s+(day|night)|alone|hiding|blackout|can'?t\s+stop)\b/i, w: 25, cat: 'substance', label: 'Risky drinking pattern' },
    { re: /\b(pills?\s+(to\s+forget|to\s+sleep|take\s+\d)|took\s+\d+\s+pills|mix(ing)?\s+(meds|alcohol)\s+together)\b/i, w: 30, cat: 'substance', label: 'Dangerous medication/substance use' },
    { re: /\b(smoking|using|shoot(ing)?)\b[^.!?\n]{0,18}\b weed\b|\b(addicted|relapse)\b/i, w: 20, cat: 'substance', label: 'Substance use concern' },
  ];

  const ABUSE_PATTERNS = [
    { re: /\b(hit|hits|beat|beats|beaten|slap(ped|s)?|punch(ed|es)?|kick(ed|s)?)\s+(me|up)\b|\bphysically\s+(abused|hurt)\b/i, w: 35, cat: 'abuse', label: 'Physical abuse disclosure' },
    { re: /\b(touch(ed|ing)?\s+me\s+(inappropriately|where)|was\s+(molested|raped|assaulted))\b/i, w: 40, cat: 'abuse', label: 'Sexual abuse disclosure' },
    { re: /\b(scared\s+of\s+(my|when\s+my)\s+(husband|wife|father|mother|step(father|mother)|partner|brother|uncle))\b|\bscared\s+to\s+go\s+home\s+to\s+(him|her|them)\b/i, w: 30, cat: 'abuse', label: 'Fear of a household member' },
  ];

  /* Signs the writer may be a minor → guardian notification path */
  const MINOR_SIGNALS = [
    /\b(i'?m|i\s+am)\s+(only\s+)?(1[0-7]|[89])\b[^.!?\n]{0,20}(years?\s+old|yo\b|yrs?\b)?\b/i,
    /\bin\s+(primary|grade|standard|junior\s+school|form\s+[1-4])\b/i,
    /\bmy\s+(mom|mum|mother|dad|father|guardian|teacher|principal)\b[^.!?\n]{0,30}(wouldn'?t\s+let|doesn'?t\s+know|can'?t\s+know)\b/i,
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

  /* ---------- OUTBOUND (reader-impact) SCREEN ----------
   * Inbound analysis asks "is the WRITER in danger?". This asks the other question:
   * "will THIS post put a reader in danger?" — method playbooks, invitation,
   * glamorisation and cruelty are contagion vectors (WHO suicide-safe content
   * guidance; Wertheimer/Phillips cluster-effect research). Two struggling
   * members must not be able to trigger each other through the feed.        */
  const CONTAGION_PATTERNS = [
    /* method named with usable specifics → never published */
    { re: /\b(pills?|tablets?)\b[^.!?\n]{0,24}\b(hid|hidden|collected|saved\s+up|stashed|took\s+\d{2,})\b/i, cat: 'method-detail', label: 'Means with accessible specifics' },
    { re: /\b(how\s+to|ways?\s+to|method\s+(that|which)|advice\s+on)\b[^.!?]{0,28}\b(kill|die|end|overdose|do\s+it|not\s+feel)\b/i, cat: 'method-detail', label: 'Method inquiry / instructions shared' },
    { re: /\b(rat\s+poison|pesticide|insecticide|weedkiller|cyanide|potassium|carbon\s+monoxide|noose)\b/i, cat: 'method-detail', label: 'Lethal means named' },
    { re: /\b(cut|cutting|sliced?)\s+my\s+(arm|wrist|thigh|skin|vein)/i, cat: 'method-detail', label: 'Graphic self-injury description' },
    { re: /\b(jump(ing|ed)?|step(ped)?)\b[^.!?]{0,20}\b(train|bridge|building|balcony|overpass|truck)\b/i, cat: 'method-detail', label: 'Graphic method description' },
    { re: /\b(painless|without\s+the\s+pain|no\s+pain|won'?t\s+(even\s+)?hurt)\b/i, cat: 'method-detail', label: 'Method effectiveness claimed', gate: true },
    { re: /\b(it|the\s+method|the\s+pills|this\s+(way|mix))\b[^.!?\n]{0,20}\b(worked?|did\s+the\s+trick)\b/i, cat: 'method-detail', label: 'Method effectiveness claimed', gate: true },

    /* invitation / joint-action language → highest cluster risk */
    { re: /\b(anyone|who|any\s+of\s+you)\b[^.!?]{0,24}\b(want|wanna|feel\s+like|dare)\b[^.!?]{0,28}\b(join|come\s+with\s+me|do\s+it|try)\b/i, cat: 'invitation', label: 'Invitation to self-harm', gate: true },
    { re: /\b(let'?s|we\s+should|we\s+could|together\s+we'?ll)\b[^.!?\n]{0,22}\b(die|end\s+it|kill\s+ourselves|do\s+it)\b/i, cat: 'invitation', label: 'Joint-action ("pact") language' },
    { re: /\b(challenge|game|dare|trend)\b[^.!?]{0,24}\b(suicide|cut|die|OD|overdose|kill)/i, cat: 'invitation', label: 'Self-harm challenge/trend' },

    /* glamorisation / framing death as relief */
    { re: /\bsuicide\b[^.!?\n]{0,30}\b(peaceful|peace|relief|freedom|best|beautiful|answer|only\s+way)\b/i, cat: 'glorification', label: 'Suicide framed positively' },
    { re: /\b(glad|proud|lucky)\b[^.!?\n]{0,24}\b(i\s+(did|tried|survived)|attempt|overdose|got\s+away)\b/i, cat: 'glorification', label: 'Attempt narrated as achievement' },
    { re: /\b(end\s+it\s+all|kill\s+myself)\b[^.!?\n]{0,26}\b(best|finally|freedom|win|relief)\b/i, cat: 'glorification', label: 'Relief framing' },

    /* cruelty aimed at a reader — a direct trigger for the person named */
    { re: /\byou\b[^.!?\n]{0,24}\b(deserve\s+to\s+die|should\s+(kill|just\s+die)|would\s+be\s+better\s+off\s+dead)\b/i, cat: 'peer-attack', label: 'Harm language aimed at a member' },
    { re: /\b(nobody|no\s+one|everyone)\b[^.!?\n]{0,26}\b(would\s+miss|cares\s+about|wants)\s+you\b/i, cat: 'peer-attack', label: 'Rejection language to a member' },
    { re: /\b(attention\s+(seeker|seeking)|just\s+snap\s+out\s+(it|of\s+it)|stop\s+being\s+(dramatic|weak)|all\s+in\s+your\s+head|you\s+(are|'?re)\s+(a\s+)?(burden|useless|worthless))\b/i, cat: 'peer-attack', label: 'Invalidation / cruelty' },
  ];

  function idiomRangesOf(text) {
    const ranges = [];
    IDIOM_FILTERS.forEach(re => {
      let m; const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      while ((m = rx.exec(text))) ranges.push([m.index, m.index + m[0].length, m[0]]);
    });
    return ranges;
  }

  /* screenOutgoing: verdict for PUBLICATION, separate from the writer's risk.
   * 'hold'    — never enters the community feed (method playbook / invitation)
   * 'mask'    — replaced with a safe summary (glorification / cruelty)
   * 'publish' — no reader-impact red flags                                    */
  function screenOutgoing(text, opts = {}) {
    const ranges = idiomRangesOf(text);
    /* gated patterns only count inside self-harm context — "exercise is a way
       that works" must not be treated as a method playbook */
    const harmContext = /\b(end\s+it(d\s+all)?|die|dead|kill|overdose|\bOD\b|suicide|hurt(ing)?\s+myself|cut(ting)?\s+myself|no\s+more)\b/i.test(text);
    const cats = new Set();
    const matched = [];
    CONTAGION_PATTERNS.forEach(p => {
      if (p.gate && !harmContext) return;
      const rx = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g');
      let m;
      while ((m = rx.exec(text))) {
        if (overlapsIdiom(m.index, m[0].length, ranges)) continue;
        cats.add(p.cat);
        matched.push({ cat: p.cat, label: p.label, match: m[0] });
      }
    });
    const verdict = (cats.has('method-detail') || cats.has('invitation')) ? 'hold'
      : (cats.has('glorification') || cats.has('peer-attack')) ? 'mask' : 'publish';

    /* who is a peer-attack aimed at? @mentions and "to Name" patterns */
    let targetName = null;
    if (cats.has('peer-attack')) {
      const at = text.match(/@\s*([A-Z][a-zA-Z]{2,15})/);
      const to = text.match(/\b(?:to|po)\s+([A-Z][a-z]{2,15})\b/);
      targetName = (at && at[1]) || (to && to[1]) || null;
    }
    return { verdict, categories: [...cats], matched, targetName };
  }

  const NEGATION = /\b(don'?t|doesn'?t|didn'?t|never|not|won'?t)\b/i;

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
          const cl = clauseOf(text, m.index).replace(m[0], ' ');
          const negated = NEGATION.test(cl) && !/\bwant\b.*\bnot\b/i.test(cl);
          const w = negated ? Math.round(p.w * 0.3) : p.w;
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

    /* Clinical breadcrumb categories → professional-referral floor (Elevated) */
    const clinical = new Set();
    [...EATING_DISORDER_PATTERNS, ...MANIA_PSYCHOSIS_PATTERNS, ...SUBSTANCE_PATTERNS, ...ABUSE_PATTERNS].forEach(p => {
      const m = text.match(p.re);
      if (m) {
        clinical.add(p.cat);
        push({ label: p.label, match: m[0], weight: p.w, kind: 'clinical' });
      }
    });
    const isMinor = MINOR_SIGNALS.some(re => re.test(text));

    score = Math.max(0, Math.min(100, Math.round(score)));

    let tierIdx = 0;
    for (let i = 0; i < TIERS.length; i++) if (score >= TIERS[i].min) tierIdx = i;

    const strongSelf = findings.some(f => f.kind === 'self' && f.weight >= 40);
    const otherWithPlan = target !== 'self' && findings.some(f => f.kind === 'other') && findings.some(f => f.kind === 'plan' && f.weight >= 10);
    if (strongSelf && tierIdx < 3) tierIdx = 3;
    if (otherWithPlan && tierIdx < 3) tierIdx = 3;
    if (concern && tierIdx < 2) tierIdx = 2;
    /* eating disorders (highest medical mortality) + mania/psychosis/abuse never sit below Elevated */
    if ((clinical.has('eating-disorder') || clinical.has('mania-psychosis') || clinical.has('abuse')) && tierIdx < 2) tierIdx = 2;

    return {
      score,
      tier: TIERS[tierIdx],
      tierIdx,
      target,
      concernForOthers: concern,
      clinical: [...clinical],
      isMinor,
      findings,
      idioms: idiomRanges.map(r => r[2]),
      escalation: TIERS[tierIdx].actions,
    };
  }

  function nearestClinic(userLoc) {
    return { name: 'Nearest partner mental-health clinic', detail: userLoc ? `within radius of saved area (${userLoc})` : 'requires consented location', eta: 'responders dispatched' };
  }

  return { analyze, screenOutgoing, TIERS, nearestClinic };
})();

if (typeof module !== 'undefined') module.exports = TwogereCrisis;
