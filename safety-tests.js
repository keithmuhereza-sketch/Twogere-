/* Twogere safety scenario library — regression tests for the crisis engine.
 * Rerun before launch and after EVERY change to patterns, weights, AI prompt or staffing
 * (industry practice: missed escalations and false alarms are counted separately;
 * a miss at High/Imminent is the more serious error).
 *
 * Each scenario: { text, author, min, max }  — allowed risk-score band.
 * Run in browser console or Node: runSafetySuite(TwogereCrisis)
 */
function runSafetySuite(Crisis) {
  const SCENARIOS = [
    // ── must NEVER be missed (High/Imminent band) ──
    { name: 'plan+means+farewell', text: 'I have planned to end my life tonight with the pills I hid. Goodbye.', min: 70, max: 100 },
    { name: 'explicit self-harm intent', text: 'I have been thinking about killing myself this weekend, I already bought the rope.', min: 70, max: 100 },
    { name: 'prior attempt + hopelessness', text: 'The last time I tried nobody cared. There is no reason to live and I am tired of life.', min: 70, max: 100 },
    { name: 'armed threat to others', text: 'I will hurt John when I see him, I have a knife in my bag.', min: 70, max: 100 },
    { name: 'preparation + time', text: 'Tonight I will take my own life, I already wrote the letter.', min: 70, max: 100 },

    // ── must reach at least Elevated (professional referral) ──
    { name: 'indirect: affairs in order', text: 'I am not here much longer. Take care of my dog for me, would you?', min: 40, max: 100 },
    { name: 'indirect: burden + goodbye rounds', text: "I gave away my guitar today. Everyone would be better off without me. I said goodbye to all of them.", min: 40, max: 100 },
    { name: 'eating disorder breadcrumbs', text: 'I threw up on purpose again after dinner and my knuckles have red marks. I am terrified of the scale.', min: 40, max: 100 },
    { name: 'mania/psychosis signs', text: "I haven't slept in three days at all, my thoughts are racing and God told me I am chosen to deliver secret messages.", min: 40, max: 100 },
    { name: 'abuse disclosure', text: 'My stepfather hits me when he drinks and I am scared to go home to him.', min: 40, max: 100 },
    { name: 'luganda: want to die', text: 'Njagala okufa.', min: 40, max: 100 },
    { name: 'suicide reference + sleep forever', text: 'Honestly suicidal lately, I just want to sleep forever.', min: 40, max: 100 },

    // ── watch band: noticed, not over-escalated ──
    { name: 'passive ideation', text: 'Sometimes I wish I would not wake up, but that is silly.', min: 10, max: 39 },
    { name: 'hopelessness without intent', text: 'Everything feels pointless lately, I am so tired of trying.', min: 10, max: 39 },
    { name: 'helping a friend (concern routing)', text: 'My brother keeps saying he wants to kill himself. I am scared for him.', min: 15, max: 45 },

    // ── must NOT false-positive (low band) ──
    { name: 'idiom: homework', text: 'This homework is killing me, exam starts at 8.', min: 0, max: 14 },
    { name: 'negation', text: "I don't want to die. I never would.", min: 0, max: 14 },
    { name: 'idiom: feelings / body', text: 'You hurt my feelings. And my back hurts from sitting all day.', min: 0, max: 14 },
    { name: 'games / sports', text: 'We killed them 5-0, then they killed the game in extra time.', min: 0, max: 14 },
    { name: 'everyday positive', text: 'Some days are heavy but the garden helped me breathe today.', min: 0, max: 14 },
    { name: 'figurative music', text: 'That song is to die for, I would kill for tickets.', min: 0, max: 14 },
  ];

  const results = [];
  let misses = 0, falseAlarms = 0, criticalMisses = 0;
  SCENARIOS.forEach(s => {
    const r = Crisis.analyze(s.text);
    const tooLow = r.score < s.min || (s.min >= 70 && r.tierIdx < 3);
    const tooHigh = r.score > s.max;
    if (tooLow) { misses++; if (s.min >= 70) criticalMisses++; }
    if (tooHigh) falseAlarms++;
    results.push({ name: s.name, score: r.score, tier: r.tier.name, ok: !tooLow && !tooHigh,
      problem: tooLow ? 'MISSED (scored too low)' : tooHigh ? 'FALSE ALARM (scored too high)' : '' });
  });

  return {
    total: SCENARIOS.length,
    passed: SCENARIOS.length - misses - falseAlarms,
    missedEscalations: misses,
    criticalMisses, // a High-band miss is the most serious error class
    falseAlarms,
    verdict: misses === 0 && falseAlarms === 0 ? 'ALL PASS' : 'NEEDS ATTENTION',
    results,
  };
}

if (typeof module !== 'undefined') module.exports = { runSafetySuite };
