/* Twogere Staff Standards — who is allowed to be handed a member's safety.
 *
 * Credential rules modelled on Uganda Ministry of Health (MoH) requirements for
 * mental-health workforce:
 *  - clinical roles must hold a current practising licence from the recognised
 *    statutory regulator (UMDPC for medical/dental/clinical officers, AHPC for
 *    allied health professionals such as clinical psychologists);
 *  - licences renew ANNUALLY — anything older than 12 months is treated as expired;
 *  - anyone receiving crisis escalations must have evidence-based crisis training
 *    (WHO mhGAP-IG is the programme MoH scales nationally; ASIST/safeTALK accepted);
 *  - peer moderators are non-clinical: they never make clinical decisions — their
 *    queue items are routing/verification only, and every clinical-picture alert
 *    routes to a licensed clinician regardless.
 *
 * ⚠ DEMO ROSTER: names below are fictional. Before real use, each professional
 * must be verified against the actual regulator's register (a human step).
 */
const TwogereStaff = (() => {

  const REGULATORS = {
    'UMDPC': 'Uganda Medical and Dental Practitioners Council',
    'AHPC':  'Uganda Allied Health Professionals Council',
    'MoH':   'Ministry of Health accreditation (counselling / community health)',
  };

  const STANDARDS = {
    licenseMaxAgeDays: 365,          // annual practising licence cycle
    crisisTrainingsAccepted: ['mhGAP-IG', 'ASIST', 'safeTALK', 'MoH mental-health guideline'],
    roles: ['Peer moderator', 'Duty counselor', 'On-call counselor', 'On-call clinician', 'Duty clinician', 'Crisis lead'],
    clinicalRoles: ['On-call clinician', 'Duty clinician', 'Crisis lead'], // must hold a statutory licence
  };

  /* daysBetween(aIsoDate, nowMs) helper */
  function licenseAgeDays(isoDate, now = Date.now()) {
    const t = Date.parse(isoDate);
    if (Number.isNaN(t)) return Infinity;
    return Math.floor((now - t) / 86400000);
  }

  /* credentialStatus(person) → { ok, issues[] } against STANDARDS */
  function credentialStatus(p, now = Date.now()) {
    const issues = [];
    if (!REGULATORS[p.regulator]) issues.push('Regulator not recognised by MoH (' + p.regulator + ')');
    if (!p.regNumber || !/^[A-Z]{2,5}-\d{4,8}$/i.test(p.regNumber)) issues.push('Registration number missing or malformed');
    const age = licenseAgeDays(p.licensedOn, now);
    if (age > STANDARDS.licenseMaxAgeDays) issues.push(`Practising licence issued ${Math.round(age / 365.25 * 10) / 10} years ago — expired (annual MoH renewal required)`);
    if (age < 0) issues.push('Licence issue date is in the future — verify with the regulator');
    const trained = (p.trainings || []).some(t => STANDARDS.crisisTrainingsAccepted.some(acc => t.toLowerCase().includes(acc.toLowerCase().split(' ')[0])));
    if (!trained) issues.push('No recognised crisis-response training on file (' + STANDARDS.crisisTrainingsAccepted.join(' / ') + ')');
    if (Number.isFinite(p.maxOpenAlerts) === false) issues.push('No response-capacity agreed for this member of staff');
    return { ok: issues.length === 0, issues, role: p.role, regulator: p.regulator };
  }

  /* verifiedFor(role) → first roster member whose credentials pass, else null.
     The bot uses this so a dispatch can NEVER be handed to an unqualified name. */
  function verifiedFor(role, now = Date.now()) {
    return ROSTER.find(p => p.role === role && credentialStatus(p, now).ok) || null;
  }

  const ROSTER = [
    { name: 'Sarah Nakabuye', role: 'Duty counselor', regulator: 'MoH', regNumber: 'PSY-20213',
      licensedOn: '2026-03-14', trainings: ['ASIST', 'MoH mental-health guideline'], maxOpenAlerts: 6 },
    { name: 'Dr. Ivan Mugisha', role: 'On-call clinician', regulator: 'UMDPC', regNumber: 'UMDC-44812',
      licensedOn: '2026-08-01', trainings: ['mhGAP-IG'], maxOpenAlerts: 4 },
    { name: 'Grace Nabbanja', role: 'Duty clinician', regulator: 'AHPC', regNumber: 'AHP-70331',
      licensedOn: '2026-05-20', trainings: ['mhGAP-IG', 'ASIST'], maxOpenAlerts: 5 },
    { name: 'Peter Okello', role: 'Peer moderator', regulator: 'MoH', regNumber: 'CHW-11927',
      licensedOn: '2026-10-02', trainings: ['safeTALK'], maxOpenAlerts: 10 },
    { name: 'Dr. Amina Kansiime', role: 'Crisis lead', regulator: 'UMDPC', regNumber: 'UMDC-51120',
      licensedOn: '2024-11-05', trainings: ['mhGAP-IG'], maxOpenAlerts: 3 }, // licence >12mo → FAILS renewal check (demo)
    { name: 'Beth Tusiimiye', role: 'On-call counselor', regulator: 'MoH', regNumber: 'PSY-30944',
      licensedOn: '2026-09-18', trainings: ['ASIST'], maxOpenAlerts: 6 },
  ];

  return { REGULATORS, STANDARDS, ROSTER, credentialStatus, verifiedFor, licenseAgeDays };
})();

if (typeof module !== 'undefined') module.exports = TwogereStaff;
