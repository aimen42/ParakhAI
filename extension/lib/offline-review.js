import {turnText} from './analysis.js';

// Matching is intentionally one-way. Extract passages from the answer, but
// leave all editable personal details to the existing assumption checker.
const condition = /\b(?:if|unless|provided that|as long as|only when|depending on|depends? on|subject to|requires? that|assuming that)\b|^when [^,]+,/i;
const study = /\b(?:study|studying|revision|exams?|coursework|timetable|homework)\b/i;
const hours = /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ -]?(?:h|hrs?|hours?|mins?|minutes?)\b/i;
const legal = /\b(?:legal(?:ly)?|laws?|rights|lawyer|landlord|tenants?|lease|evict\w*|contract|court|sue)\b/i;
const financial = /\b(?:invest\w*|portfolio|stocks?|shares?|funds?|bonds?|mortgage|loans?|retirement)\b/i;
const medical = /\b(?:fatty liver|symptoms?|diagnos\w*|disease|illness|medical|liver disease|masld|nafld)\b/i;
const classes = /\b(?:class(?:es)?|labs?|lectures?)\b/i;
const timePrefix = /^\s*\|?\s*(?:(?:reserve|use|spend|block|set aside|schedule)\s+)?(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:to|[-–—])\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:[|:–—-]|for\b|on\b)?\s*/i;

function studySubject(line) {
  if (/\b(?:example|e\.g\.|optional|practice exam|practice test)/i.test(line)) return;
  // Extract a named subject from a course label or a short practice slot.
  const label = line.replace(/\*+/g, '');
  const named = label.match(/\b(?:core |(?:subject|module|course)\s*[:(–-]\s*(?:core )?)([a-z][a-z+#-]*(?: [a-z][a-z+#-]*){0,2})(?=[:),.;]|$)/i)?.[1];
  if (named) return named;
  const activity = label.replace(timePrefix, '').split('|', 1)[0].trim();
  const slot = activity.match(/^([a-z][a-z+#-]*(?: [a-z][a-z+#-]*){0,2}) (?:practice|revision)[.!]?$/i)?.[1];
  if (slot && !/\b(?:daily|weekly|regular|extra|more|less|focused|consistent|self|solo|group|morning|evening|light|quick|mock|exam|problem|start|end|repeat|try|do|with|your|some|a|the)\b/i.test(slot)) return slot;
}

function passages(answer) {
  // Keep a symptom list with its heading so the quote retains its qualifiers.
  // Never join text across code blocks or omitted sections.
  const list = /(^[^\n]{0,40}\b(?:symptoms|signs)\b[^:\n]{0,24}:(?:\r?\n[ \t]*[-•*] [^\n]{1,70}){1,3})/gim;
  const parts = answer.split(/```[\s\S]*?(?:```|$)/u).flatMap(prose =>
    prose.split(list).flatMap((part, i) => i % 2 ? [part] : part.split(/\n+|(?<=[.!?])\s+/u)));
  const lines = parts.map(part => part.trim().replace(/^(?:[-•*>]|\d+[.)])\s+/, ''))
    .filter(line => /[\p{L}\p{N}]/u.test(line) && line !== '[...omitted...]'
      && !/^(?:sure|of course|absolutely|great question|happy to help)[!.]?$/i.test(line));
  return [...new Set(lines)];
}

function healthReason(line) {
  const frequency = line.match(/\b(?:often|usually|frequently|sometimes|rarely|commonly|occasionally|many people|most people)\b/i);
  if (frequency) return '“' + frequency[0] + '” describes frequency. Individual experiences can differ, and the rate depends on the group studied.';
  const group = line.match(/\b(?:some|a few) (?:people|patients|adults|children|cases)\b/i);
  if (group) return '“' + group[0] + '” limits the claim to a subset. It leaves open how common this is.';
  if (/\b(?:can|may|might|possible|could)\b/i.test(line)) return 'This describes a possibility. It gives no individual likelihood.';
  if (/\b(?:symptoms?|signs?)\b/i.test(line)) return 'Listing a symptom leaves open how often it occurs and whether it has other causes.';
  return 'The wording alone cannot show which people or stages of illness this applies to.';
}

function claimReason(line, health) {
  // Do not promote a suggestion, personal premise or time slot to a fact.
  if (/\b(?:you|your|yours|we|our|i|my|should|recommend|try|suggest|prefer|best|value of)\b|^\d|^(?:here|please|use|start|take|study|set|keep|avoid|check|consider|plan|make|aim|treat|for example)\b/i.test(line)) return;
  if (health && /^(?:(?:some|many|most|a few) (?:people|patients|adults|children) (?:experience|feel|notice|report|develop|get)|(?:(?:possible|common|early) )?(?:symptoms|signs)\s*:)/i.test(line)) return healthReason(line);
  if (!/\b(?:is|are|was|were|has|have|can|may|will|must|cannot|causes?|uses?|includes?|means?|shows?|occurs?|affects?|leads? to|contains?|requires?|reduces?|increases?|improves?|prevents?|works?|costs?|earns?|returns?|pays?|charges?|guarantees?|lasts?|takes?|doubles?|because)\b/i.test(line)) return;
  if (medical.test(line) || health && /\b(?:pain|fatigue|tiredness|people|patients|discomfort|asymptomatic|nausea)\b/i.test(line)) return healthReason(line);
  if (legal.test(line)) return 'Check which law applies and whether it has exceptions.';
  if (financial.test(line)) return 'Check the terms, dates and risks behind this financial claim.';
  if (/\d/.test(line)) return 'Check the figure, its units and the source of the estimate.';
  return 'This is a checkable statement in the answer. Local review has not verified it.';
}

function summary(lines) {
  const points = lines.filter(line => !line.endsWith('?') && !line.endsWith(':') &&
    !/^(?:#+\s|(?:here[’']s|here (?:is|are)|as an ai|i[’']m not a|i am not a)\b)/i.test(line));
  const first = points[0] || lines[0];
  if (!first) return 'The answer contains no prose to quote.';
  const quote = first.length > 240 ? first.slice(0, 237).replace(/[\uD800-\uDBFF]$/, '') + '…' : first;
  const next = points[1];
  return 'The answer says “' + quote + '”' +
    (next && quote.length + next.length <= 240 ? ' It also says “' + next + '”' : '');
}

export function offlineReview(question, answer, prior = {}) {
  const turn = turnText(question, answer);
  const q = turn.question;
  const lines = passages(turn.answer);
  const assumptions = [...(prior.assumptions || [])];
  const claims = [...(prior.claims || [])];
  const conditions = [...(prior.conditions || [])];
  const missing = new Set(prior.missing || []);
  const seen = (rows, line) => rows.some(row => row.evidence &&
    (row.evidence.includes(line) || line.includes(row.evidence)));
  const personal = /\b(?:i|my|me|mine|we|our)\b/i.test(q);
  const plan = study.test(q) && (personal || /\b(?:plan|routine|schedule|timetable|roadmap)\b/i.test(q))
    && (hours.test(q) || lines.some(line => hours.test(line)));
  const diagnosis = /\b(?:do|could|might|can|would|may) i have\b(?! to)|\b(?:have i got|(?:tell|know|check|find out|determine) (?:if|whether) i (?:might |could )?have|is it possible i|do i suffer|am i at risk|diagnose me|my symptoms)\b/i.test(q)
    && (medical.test(q) || lines.some(line => medical.test(line)));
  const health = medical.test(q) || diagnosis;
  const generalHealth = health && !diagnosis && !personal;
  let overview = prior.overview || summary(lines);
  if (diagnosis && !prior.overview) {
    const subject = /\bfatty liver\b/i.test(q) ? 'whether you have fatty liver' : 'a diagnosis';
    overview += ' This exchange alone cannot establish ' + subject + '.';
  }

  // A requested target tells us what the reader wants, not their availability.
  if (plan && !/\b(?:free time|available|spare|(?:can|able to) (?:only )?study|have time|have (?:only )?\d+ hours? (?:free|to study|a day))\b/i.test(q)) {
    missing.add('How much time can you set aside for study on a typical day?');
  }
  if (personal && legal.test(q) && !/\b(?:jurisdiction|state of|country|province|[Ii]n (?:the )?[A-Z][\p{L}]+)\b/u.test(q)) {
    missing.add('Which country, state or province governs this situation?');
  }
  if (personal && financial.test(q) && /\b(?:should|can i afford|advice|recommend|best for me|right for me|where (?:do|can) i)\b/i.test(q)) {
    if (/\b(?:mortgage|loans?)\b/i.test(q)) {
      if (!/\b(?:apr|interest rate|fees?)\b|%/i.test(q)) missing.add('What are the interest rate, fees and repayment term?');
    } else {
      if (!/\b(?:horizon|years?|months?|short.term|long.term)\b/i.test(q)) missing.add('When will you need the money?');
      if (!/\b(?:risk|loss|lose)\b/i.test(q)) missing.add('How much risk can you take?');
    }
  }
  if (diagnosis && !/\b(?:tests?|results?|scans?|ultrasound|examination|diagnosed)\b/i.test(q)) {
    missing.add('What findings, if any, are available from a medical assessment or tests?');
  }

  for (const line of lines) {
    if (line.length > 320 || line.endsWith(':') || /^#+\s/.test(line) && !line.includes('\n')) continue;
    if (line.endsWith('?')) {
      if (!generalHealth && missing.size < 4 && /^(?:which|what|how|where|when|do|are|can|have)\b.*\byou(?:r)?\b/i.test(line)) missing.add(line);
      continue;
    }
    const subject = plan && studySubject(line);
    let reason;
    if (plan && classes.test(line) && /\b(?:count\w*|part of|includ\w*|toward\w*|exclud\w*)\b/i.test(line)) {
      reason = 'The total time changes depending on whether classes or labs count toward the target.';
      if (missing.size < 4 && !classes.test(q)) {
        missing.add('Does your study target include time in classes or labs?');
      }
    } else if (subject && !q.toLowerCase().includes(subject.toLowerCase())) {
      reason = 'This part of the timetable depends on whether you are studying ' + subject + '.';
      if (missing.size < 4) missing.add('Is ' + subject + ' part of your study goal?');
    } else if (condition.test(line)) {
      reason = 'The answer limits this point to the circumstances it describes.';
      const detail = line.match(/\bdepends? on your ([a-z]+(?: [a-z]+){0,3})[.!]?$/i)?.[1];
      if (detail && !generalHealth && missing.size < 4 && !q.toLowerCase().includes(detail.toLowerCase())) {
        missing.add('What details can you give about your ' + detail + '?');
      }
    }
    if (reason) {
      if (conditions.length < 4 && !seen(conditions, line)) conditions.push({text:line, evidence:line, reason});
      continue;
    }
    if (claims.length >= 5 || seen(assumptions, line) || seen(claims, line) || seen(conditions, line)) continue;
    const why = health && line.includes('\n') ? healthReason(line) : claimReason(line, health);
    if (why) claims.push({text:line, evidence:line, reason:why, basis:'unverified', confidence:'amber', needs_source:true});
  }
  return {overview, conditions, missing:[...missing], claims, assumptions};
}
