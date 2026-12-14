// Only check a single, ordered daily schedule with an explicit study target.
// Ambiguous labels, overlapping times or alternative schedules skip the total.
const range = /^(\d{1,2}):([0-5]\d)\s*(am|pm)?\s*(?:[-–—−]|to)\s*(\d{1,2}):([0-5]\d)\s*(am|pm)?(?:\s|[|:–—-])+(.+)$/i;
const school = /\b(?:study(?:ing)?|classes?|lectures?|labs?|revision|revise|review|practice|coursework|homework|reading|assignments?|subject|exam|maths?|problem solving|coding|research|lessons?|mock test|flashcards?|notes)\b/i;
const other = /\b(?:sleep|break|breakfast|lunch|dinner|exercise|workout|free time|rest|leisure|walk|snack|commute|relax|meal|refresh|shower|downtime|personal time)\b/i;

function clock(hour, minute, meridiem, from, fullDay) {
  if (meridiem && (hour > 12 || hour < 1)) return NaN;
  const explicit = !!meridiem || fullDay;
  let time = minute + (meridiem ? hour % 12 + (meridiem.toLowerCase() === 'pm' ? 12 : 0)
    : fullDay ? hour : hour % 12) * 60;
  if (!explicit && time < from) time += 720;
  return time;
}

export function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && hours + ' h', minutes % 60 && minutes % 60 + ' min'].filter(Boolean).join(' ');
}

export function studyTotal(question, answer) {
  if (question.length > 8000 || answer.length > 32000 ||
      /\b(?:weekly|week|month|total across|between|at (?:least|most)|up to)\b/i.test(question)) return;
  const targets = [...question.matchAll(/\b(\d{1,2}(?:\.\d+)?)\s*-?\s*(?:hours?|hrs?|h)\b/gi)];
  if (targets.length !== 1) return;
  const before = question.slice(0,targets[0].index);
  const after = question.slice(targets[0].index + targets[0][0].length);
  if (!/\b(?:study|studying|revise|revision)(?:\s+(?:for|a|of|plan|schedule|daily|routine|timetable|about|exactly))*\s*$/i.test(before) &&
      !/^\s+(?:of\s+)?(?:focused\s+)?(?:study|studying|revision)\b/i.test(after)) return;
  const target = Math.round(Number(targets[0][1]) * 60);
  if (target < 1 || target > 1440) return;
  const entries = [];
  let fullDay = false;
  for (const line of answer.split('\n')) {
    const quote = line.trim();
    const clean = quote.replace(/\*/g, '').replace(/^[|•\s-]+/, '');
    const match = clean.match(range);
    if (!match) {
      if (/\d{1,2}:\d\d\s*(?:am|pm)?\s*(?:[-–—−]|to)\s*\d/i.test(clean)) return;
      continue;
    }
    const [, h1, m1, a1, h2, m2, a2, label] = match;
    if (quote.length > 300 || Number(h1) > 23 || Number(h2) > 24 ||
        (h2 === '24' && Number(m2) !== 0) || /\b(?:optional|alternative|either)\b/i.test(label)) return;
    const included = school.test(label);
    if (included === other.test(label)) return;
    fullDay ||= Number(h1) > 12 || Number(h2) > 12 || Number(h1) === 0 || Number(h2) === 0;
    entries.push({h1:Number(h1),m1:Number(m1),a1,h2:Number(h2),m2:Number(m2),a2,quote,included});
  }
  let first, previous = 0, minutes = 0;
  const blocks = [];
  for (const row of entries) {
    const start = clock(row.h1,row.m1,row.a1,previous,fullDay);
    const end = clock(row.h2,row.m2,row.a2,start,fullDay);
    first ??= start;
    if (!Number.isFinite(end-start) || start < previous || end <= start || end-start > 480 ||
        end-first > 1080 || end > 1440 || (previous && start-previous > 360)) return;
    previous = end;
    if (row.included) {
      minutes += end-start;
      blocks.push({text:row.quote,minutes:end-start});
    }
  }
  if (blocks.length < 2) return;
  return {minutes, target, blocks};
}
