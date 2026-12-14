import {duration, studyTotal} from './timetable.js';

// Match a whole printed assertion. Never execute the answer or evaluate fragments
// of longer expressions. Fixed-point integers keep checks such as 0.1 + 0.2 exact.
const operand = String.raw`([−-]?\d{1,8}(?:\.\d{1,4})?)`;
const equation = new RegExp('^' + operand + '\\s*([+−×÷*/-])\\s*' + operand + '\\s*=\\s*' + operand + '$');
const unit = 10000n;
function scaled(value) {
  const [whole, part = ''] = value.replace('−','-').split('.');
  return BigInt(whole + part.padEnd(4, '0'));
}
function decimal(value) {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(5, '0');
  return sign + digits.slice(0, -4) + ('.' + digits.slice(-4)).replace(/\.?0+$/, '');
}

function arithmetic(line) {
  const match = line.match(equation);
  if (!match) return;
  const [, left, op, right, result] = match;
  const a = scaled(left), b = scaled(right), stated = scaled(result);
  let actual;
  if (op === '+') actual = a + b;
  else if (op === '-' || op === '−') actual = a - b;
  else if (op === '*' || op === '×') {
    if (a * b % unit) return;
    actual = a * b / unit;
  } else {
    if (!b || a * unit % b) return;
    actual = a * unit / b;
  }
  // A short decimal may be a rounded representation of a more precise result.
  if (actual !== stated && result.includes('.')) {
    const precision = 10n ** BigInt(4 - result.split('.')[1].length);
    if ((actual > stated ? actual - stated : stated - actual) < precision) return;
  }
  const wrong = actual !== stated;
  const fact = decimal(a) + ' ' + op + ' ' + decimal(b) + ' = ' + decimal(actual) + '.';
  return {wrong, fact:wrong ? fact + ' The printed result ' + decimal(stated) + ' is incorrect.' : fact};
}

const weekdays = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const months = 'January February March April May June July August September October November December'.split(' ');
const weekday = '(' + weekdays.join('|') + ')';
const dayFirst = new RegExp('^' + weekday + ',? (.+)$', 'i');
const dateFirst = new RegExp('^(.+?)(?: (?:is|was|will be|falls on|fell on) (?:a )?|, )' + weekday + '$', 'i');

function calendar(line) {
  const first = line.match(dayFirst);
  const last = !first && line.match(dateFirst);
  if (!first && !last) return;
  const [, dayName, date] = first || [null, last[2], last[1]];
  const iso = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const us = date.match(/^([a-z]+) (\d{1,2}),? (\d{4})$/i);
  const uk = date.match(/^(\d{1,2}) ([a-z]+) (\d{4})$/i);
  if (!iso && !us && !uk) return;
  const year = Number(iso?.[1] ?? us?.[3] ?? uk[3]);
  const month = iso ? Number(iso[2]) - 1 :
    months.findIndex(name => name.toLowerCase() === (us?.[1] ?? uk[2]).toLowerCase());
  const day = Number(iso?.[3] ?? us?.[2] ?? uk[1]);
  if (year < 1600 || month < 0 || month > 11 || day < 1 || day > 31) return;
  const when = new Date(Date.UTC(year, month, day));
  // Reject rollover dates, such as 31 April, before computing the weekday.
  if (when.getUTCMonth() !== month) return;
  const actual = weekdays[when.getUTCDay()];
  const stated = weekdays.find(d => d.toLowerCase() === dayName.toLowerCase());
  const wrong = actual !== stated;
  const fact = day + ' ' + months[month] + ' ' + year + ' falls on ' + actual + '.';
  return {wrong, fact:wrong ? fact + ' The draft says ' + stated + '.' : fact};
}

// A proposed counterexample or quoted error isn't a claim by the author.
// Skip even a bare equation when nearby prose casts doubt on the assertion.
const uncertain = /\b(?:if|suppose|assume|examples?|quote[ds]?|claimed|draft|mistakes?|typo|incorrect|wrong|false|errors?|counterexample|correct|corrected|correction|actually|instead|not|no|never|inaccurate|impossible|approximately|rounded|estimate)\b|n['’]t\b|["“”‘’`]|(?:^|\n)\s*(?:>|~~~)/i;
function* assertions(answer) {
  if (typeof answer !== 'string' || answer.length > 32000 || uncertain.test(answer)) return;
  for (const row of answer.split(/\n|(?<=[.!?])\s+/)) {
    if (row.length > 160) continue;
    const line = row.trim().replace(/^(?:[-•*] |\d+[.)] )/, '')
      .replace(/^(?:(?:result|total|calculation|date): |the result is |the date is |the (?:meeting|exam|event|deadline|appointment) (?:is|was|will be) on )/i,'')
      .replace(/[.!]$/, '').replace(/\s+/g, ' ');
    const check = arithmetic(line) || calendar(line);
    if (check) yield check;
  }
}

export function collectChecks({question = '', answer = ''} = {}) {
  const facts = new Set();
  const timetable = studyTotal(question, answer);
  if (timetable) {
    const {blocks, minutes, target} = timetable;
    const delta = minutes - target;
    const difference = delta ? duration(Math.abs(delta)) + (delta > 0 ? ' above ' : ' below ') : 'equal to ';
    facts.add('The ' + blocks.length + ' listed study blocks total ' + duration(minutes) +
      ', ' + difference + 'the target of ' + duration(target) + '.');
  }
  for (const {fact} of assertions(answer)) {
    facts.add(fact);
    if (facts.size === 8) break;
  }
  return [...facts];
}

export function contradictsChecks(answer) {
  for (const {wrong} of assertions(answer)) if (wrong) return true;
  return false;
}
