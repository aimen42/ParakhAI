import {collectChecks} from './checks.js';

// Preserve formatting in the user's own request. Keep each quoted clarification
// on one line, including when a field contains newlines, quotes or bidi controls.
const clean = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim()
  : '';
const quote = text => JSON.stringify(clean(text).replace(/\s+/g, ' '));

function clarification(row) {
  const question = clean(row.question);
  const value = clean(row.value);
  if (row.mode === 'rejected' && clean(row.assumption)) {
    return 'Discard the assumption ' + quote(row.assumption) + ' and revisit any choices based on it.';
  }
  if (row.mode === 'delegated' && question) {
    return 'For ' + quote(question) + ' please choose what best fits my requirements and explain why.';
  }
  if (row.mode === 'skipped' && question) {
    return 'For ' + quote(question) + ' show how the answer varies if it matters.';
  }
  if (!value || !['confirmed', 'corrected'].includes(row.mode)) return '';
  if (row.key === 'train_trip') return 'Trip details — ' + quote(value);
  if (row.key === 'train_waitlist') return 'Waitlist status — ' + quote(value);
  return (question ? quote(question) + ' — ' : '') + quote(value);
}

// Prepare a follow-up for the original assistant. Only use the current, visible
// choices. Neither the model's generated answer nor its instructions, inferred
// facts or previously stored choices belong in a message from the user.
export function composePrompt(state, changes = []) {
  const {turn, report, manual, prospective, earlier, supplemental, checks} = state;
  const standalone = manual || prospective;
  const question = clean(turn?.question) || clean(earlier);
  const parts = [];
  if (standalone && question) parts.push(question);
  else if (earlier && question) parts.push('Please revisit my earlier question ' + quote(question) + '.');
  if (manual && clean(supplemental)) parts.push('My additional context is ' + quote(supplemental) + '.');

  const lines = changes.map(clarification).filter(Boolean);
  if (lines.length) parts.push(lines.map(line => '• ' + line).join('\n'));

  // Only relay results reproducible from this turn by the local calculator.
  if (checks?.length && turn?.answer) {
    const verified = collectChecks(turn).filter(fact => checks.includes(fact));
    if (verified.length) parts.push('Please double-check the following. ' + verified.join(' '));
  }

  // A trip question alone could be about a route or a fare. Only ask for
  // confirmation odds when this is actually a waitlist conversation.
  const train = changes.some(row => row.key === 'train_waitlist' ||
    (row.key === 'train_trip' && /\b(?:[a-z]{0,2}wl(?=\b|\d)|wait(?:ing)?[ -]?list|waiting \d+|confirm\w*)/i.test(question)));
  const request = [];
  if (train) {
    request.push('Please reassess my chances of confirmation and explain which details matter most. Give a percentage only if you have reliable data for this trip.');
  } else if (standalone) {
    request.push('Please answer my question directly, respecting all my requirements.');
  } else if (lines.length) {
    request.push('Please update your answer using these details. Keep my other requirements and briefly explain what changes.');
  } else {
    request.push('Please recheck your answer against my original request. Correct any mistakes and flag assumptions that could change the result.');
  }
  if (!train && report?.external_verification_required?.length) {
    request.push('Verify the key facts where possible and say what you could not check.');
  }
  if (!lines.length && report?.clarification_questions?.length) {
    request.push('Where information is missing, explain the alternatives without guessing my preferences.');
  }
  parts.push(request.join(' '));
  return parts.join('\n\n');
}

// Construct the exact same outgoing text in the panel and trusted worker.
// This field lets the user add context even when no question was necessary.
export function chatMessage(state,changes,extra='') {
  const detail = clean(extra).slice(0,1000);
  return composePrompt(state,changes) + (detail ? '\n\nAdditional details\n' + detail : '');
}
