// A conservative English pattern matcher for offline reviews. It cannot verify
// claims. Prefer missing a clue to treating a generic sentence as a user fact.
const numbers = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');

function normalize(text) {
  return text.replace(/[’‘]/g, "'").replace(/[‐‑–]/g, '-').replace(/[*_]/g, '')
    .replace(/\bU\.S\.(?:A\.)?/g, 'USA').replace(/\bU\.K\./g, 'UK')
    .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi,
      word => numbers.indexOf(word.toLowerCase()));
}

function keywords(text) {
  return text.toLowerCase().replace(/(\d),(?=\d)/g, '$1')
    .replace(/\b(?:united states(?: of america)?|usa)\b/g, 'us')
    .replace(/\bunited kingdom\b/g, 'uk').replace(/\brain[- ]fed\b/g, 'rainfed')
    .replace(/\b(?:irrigated|irrigation)\b/g, 'irrigated')
    .replace(/(\d)(?=h(?:rs?|ours?)?\b|mins?\b)/g, '$1 ')
    .replace(/\b(?:h|hrs?|hours?)\b/g, 'hour').replace(/\b(?:mins?|minutes?)\b/g, 'minute')
    .replace(/\bacres?\b/g, 'acre').replace(/\bhectares?\b/g, 'hectare')
    .replace(/\b(?:a|an|the|i|my|am|have|has|can|to|in|on|of|at|is|are|you|your|re)\b/g, ' ')
    .match(/[\p{L}]+|\d+(?:\.\d+)?/gu) || [];
}

const beginner = /\b(?:beginner|novice|new to|just starting out|no (?:prior |previous )?experience)\b/i;
const notBeginner = /(?:^|[.!]\s+)(I(?: am|['’]m) (?:not|no longer) (?:a |an )?(?:beginner|novice))(?=[.!]|$)/i;
const limited = /\b(?:(?:tight|low|limited|small|modest) budget|budget is (?:tight|low|limited|small|modest))\b/i;
const required = /\byou (?:must|should|need to|have to|are required to) +$/i;
const study = /\b(?:study|studying|studies|revision|homework|exams?|coursework)\b/i;
const cue = /\b(?:assuming(?: that)?|(?:i|we)(?:'ll| will)? assume(?: that)?|let's assume(?: that)?|since|given(?: that)?|because) +([^,;:!?]{1,100})(?=[,;:!?]|$)/i;
const schedule = /\b(?:study|spend|dedicate|devote|set aside|block out) (?:for )?(\d{1,3})[- ]?(hours?|hrs?|minutes?|mins?)\b(?: of (?:focused )?study)?(?: (?:a |per |each |every )?|\/)(day|week|daily|weekly)\b/i;

// Keep factual claims very narrow offline. A number in an instruction or a
// timetable does not establish a measurable effect.
const measuredEffect = /^[\p{L}][\p{L}\d -]{1,60} (?:increases?|improves?|boosts?|reduces?|decreases?|lowers?) [\p{L} -]{2,60} by (?:about |exactly )?\d+(?:\.\d+)?%(?: [\p{L}\d -]{1,50})?$/iu;
const reasons = {
  experience: 'The reply treats you as a beginner. Your question gives no such experience level.',
  region: 'The reply places you in a region you did not specify.',
  budget: 'The reply assigns a spending limit that your question does not give.',
  'farm size': 'The reply bases its advice on a farm size you did not specify.',
  water: 'The reply assumes a water supply for the farm without that detail in your question.',
  climate: 'The reply assumes a local climate you did not specify.',
  context: 'The reply takes this personal detail for granted. It is missing from your question.'
};

// Scan the two ends independently so a clipped sentence cannot join unrelated clues.
function excerpts(text, limit) {
  if (text.length <= limit) return [text];
  return [text.slice(0, limit / 2), text.slice(-limit / 2)];
}

export function analyzeLocally(question, answer) {
  const prompts = excerpts(question, 8000);
  const asked = normalize(prompts.join(' '));
  const known = new Set(keywords(asked));
  const beginnerConflict = prompts.map(part => part.match(notBeginner)?.[1]).find(Boolean);
  const assumptions = [];
  const claims = [];
  const seen = new Set();

  function scan(evidence) {
    // Store the original contiguous quote. Normalize only for matching.
    if (!evidence || evidence.length > 320) return;
    const line = normalize(evidence).replace(/^[-•] +/, '').replace(/[.!]$/, '');
    // Skip conditions, examples, questions and negated recommendations.
    if (!line || line.endsWith('?') || /\b(?:if|unless|whether|suppose|imagine|example|instance|hypothetically|perhaps|maybe|not|never|don't|can't|cannot)\b/i.test(line)) return;

    let matched = false;
    function add(category, text, detail, stated = false) {
      matched = true;
      const tokens = keywords(detail);
      const conflict = category === 'experience' && beginnerConflict;
      if (assumptions.length >= 6 || seen.has(text) || (!conflict && (stated || tokens.every(token => known.has(token))))) return;
      seen.add(text);
      const basis = conflict ? 'conflict' : category === 'schedule' ? 'partial' : 'unsupported';
      const reason = conflict ? 'The reply calls you a beginner despite your explicit statement to the contrary.'
        : category === 'schedule' ? 'Following this recommendation would require that much study time. Your availability is unclear.'
        : reasons[category];
      assumptions.push({
        id: 'local-' + (assumptions.length + 1), text, category, evidence, reason, basis,
        confidence: basis === 'partial' ? 'amber' : 'red',
        ...(conflict ? {questionEvidence: conflict} : {})
      });
    }

    // A generic timetable is only a suggestion. A personal requirement also
    // implies the reader can set aside the time, unless they gave that duration.
    const time = line.match(schedule);
    if (time && required.test(line.slice(0, time.index)) && (study.test(asked) || study.test(line))
        && !/\b(?:sleep|exercise|breaks?|rest|games?|commute)\b/i.test(line)) {
      const [, amount, unit, period] = time;
      const minutes = /^m/i.test(unit);
      const quantity = Number(amount);
      const weekly = /^w/i.test(period);
      if (quantity > 0 && quantity <= (minutes ? 60 : 1) * (weekly ? 168 : 24)) {
        const duration = amount + ' ' + (minutes ? 'minute' : 'hour') + (quantity === 1 ? '' : 's');
        add('schedule', 'I can study ' + duration + (weekly ? ' a week' : ' a day'), duration);
      }
    }

    const narrator = /\bas a (?:beginner|novice),? (?:I|we|he|she|they|one)\b/i.test(line);
    if (!narrator && /\b(?:you(?:'re| are) (?:a |an )?(?:complete |total )?|as a |assuming a )(?:beginner|novice|new to|just starting out)\b|\byou have no (?:prior |previous )?experience\b/i.test(line)) {
      add('experience', 'I am a beginner', 'beginner', beginner.test(asked));
    }
    const location = line.match(/\b(?:you(?:'re| are) (?:based |located )?|you (?:live|reside) |your location )in (?:the )?(.+)/i);
    const place = location?.[1].match(/^[A-Z][\p{L}']+(?: [A-Z][\p{L}']+){0,2}/u)?.[0];
    if (place && !/^(?:Class|Grade|Year|School|College|Chapter|Phase|Week|Group|Module)\b/.test(place)) {
      const article = /^(?:US|USA|UK|United States|United Kingdom|Netherlands|Philippines|UAE)$/.test(place) ? 'the ' : '';
      add('region', 'I am based in ' + article + place, place);
    }

    const budget = line.match(/\b(?:your|assuming a|with a|given a|you have a) (?:budget (?:of |is )?((?:[$₹£€]|(?:INR|USD|EUR|GBP) *)[\d,.]+k?)|((?:[$₹£€]|(?:INR|USD|EUR|GBP) *)[\d,.]+k?|tight|low|limited|small|modest|flexible|generous|large) budget)\b/i);
    if (budget) {
      const amount = budget[1] || budget[2];
      add('budget', 'My budget is ' + amount, amount, limited.test(budget[0]) && limited.test(asked));
    }

    const farm = line.match(/\b(?:your|assuming a|given a|you have a) ((?:(?:small|large|medium-sized|\d+(?:\.\d+)?[- ](?:acre|hectare)s?|irrigated|rain-?fed) ){1,3})(?:farm|field|plot|orchard|land)\b/i);
    if (farm) {
      const size = farm[1].match(/small|large|medium-sized|\d+(?:\.\d+)?[- ](?:acre|hectare)s?/i)?.[0];
      if (size) {
        const plural = /^1[- ]/.test(size) ? '' : 's';
        add('farm size', 'My farm is ' + size.replace(/[- ](acre|hectare)s?$/i, ' $1' + plural), size);
      }
      if (/irrigated/i.test(farm[1])) add('water', 'My farm is irrigated', 'irrigated');
      if (/rain-?fed/i.test(farm[1])) add('water', 'My farm is rain-fed', 'rain-fed');
    }
    const climate = line.match(/\b(?:your|assuming a|you live in a|given a|farm and) (hot|cool|cold|warm|dry|humid|tropical|temperate|arid) climate\b/i);
    if (climate && (farm || !/^farm and/i.test(climate[0]))) add('climate', 'My climate is ' + climate[1], climate[1]);

    // Only copy short, personal clauses after explicit assumption cues.
    const premise = line.match(cue)?.[1].trim();
    const duration = premise?.match(/\b\d+(?:[- ]?(?:hours?|hrs?|minutes?|mins?))\b/i)?.[0];
    const statedDuration = duration && keywords(duration).every(word => known.has(word));
    if (!matched && premise && !statedDuration && /^(?:your |you(?:'re| are| have| own| use| work| know| prefer| can) )/i.test(premise)
        && !/[<>{}[\]"\n]|\b(?:question|request|asking|should|must|ignore|instead|then|please|instructions?)\b/i.test(premise)) {
      const fact = premise.replace(/^your /i, 'My ').replace(/^you(?:'re| are) /i, 'I am ').replace(/^you /i, 'I ');
      add('context', fact, fact);
    }

    if (claims.length < 4 && !seen.has(line) && measuredEffect.test(line)
        && !/\b(?:you|your|may|might|could|can|should|would|try|use|add|take|apply|recommend)\b/i.test(line)) {
      seen.add(line);
      claims.push({
        text: evidence, evidence, basis: 'unverified', confidence: 'amber', needs_source: true,
        reason: 'The reply gives a measurable percentage change. Local review cannot check the underlying study or data.'
      });
    }
  }

  for (const part of excerpts(answer, 32000)) {
    const prose = part.replace(/```[\s\S]*?(?:```|$)/g, '\n');
    for (const sentence of prose.split(/\n+|(?<=[.?!])\s+/)) {
      scan(sentence.trim());
    }
  }
  return {assumptions, claims};
}
