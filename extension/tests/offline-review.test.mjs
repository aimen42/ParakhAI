import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeLocally} from '../lib/local.js';
import {offlineReview} from '../lib/offline-review.js';

function review(question, answer) {
  const prior = analyzeLocally(question, answer);
  const result = offlineReview(question, answer, prior);
  assert.deepEqual(result.assumptions, prior.assumptions);
  assert.ok(result.overview);
  for (const row of [...result.conditions, ...result.claims]) {
    assert.ok(row.evidence && row.evidence.length <= 320 && answer.includes(row.evidence));
    assert.ok(row.reason && row.text);
  }
  for (const row of result.claims) {
    assert.deepEqual([row.basis, row.confidence, row.needs_source], ['unverified','amber',true]);
  }
  return result;
}

test('general symptoms receive an answer review without asking for personal health details', () => {
  const first = 'Fatty liver often has no noticeable symptoms, especially in its early stages.';
  const next = 'Someone can have fatty liver and feel completely healthy.';
  const answer = first + ' ' + next;
  const general = review('What are the symptoms of fatty liver?', answer);
  assert.deepEqual(general.missing, []);
  assert.deepEqual(general.assumptions, []);
  assert.ok(general.overview.includes(first));
  assert.deepEqual(general.claims.map(row => row.evidence), [first, next]);
  assert.match(general.claims[0].reason, /often.*frequency.*differ/i);
  assert.match(general.claims[1].reason, /possibility/i);
  const personal = review('what are the symptoms of fatty liver do i have it?', answer);
  assert.ok(personal.overview.includes(first));
  assert.match(personal.overview, /cannot establish whether you have fatty liver/);
  assert.match(personal.missing.join(' '), /assessment|tests/);
  assert.deepEqual(personal.assumptions, []);
});

test('keeps the scope of symptom descriptions, including people and frequency', () => {
  const lines = ['Some people notice fatigue.', 'Pain sometimes occurs.', 'Possible symptoms: nausea and tiredness.'];
  const result = review('Which symptoms can occur?', lines.join(' '));
  assert.deepEqual(result.claims.map(row => row.evidence), lines);
  assert.match(result.claims[0].reason, /some people.*subset/i);
  assert.match(result.claims[1].reason, /sometimes.*frequency/i);
  assert.match(result.claims[2].reason, /possibility/i);
  assert.deepEqual(result.missing, []);
  const list = 'Possible symptoms:\n- Fatigue\n- Abdominal discomfort';
  const grouped = review('What are the symptoms?', list);
  assert.equal(grouped.claims[0].evidence, list);
  assert.match(grouped.claims[0].reason, /possibility/i);
});

test('a daily goal does not establish availability, classes or study subjects', () => {
  const question = 'i want to study 10 hours a day';
  const lines = ['Treat classes and labs as part of the 10, or it becomes a 15-hour day.',
    'Hardest subject (core EEE: circuits, maths).', 'Web development practice.'];
  const result = review(question, lines.join(' '));
  assert.deepEqual(result.assumptions, []);
  assert.deepEqual(result.claims, []);
  assert.deepEqual(result.conditions.map(c => c.evidence), lines);
  assert.match(result.missing.join(' '), /time.*classes.*EEE.*web development/i);
  const given = review('I can study 10 hours a day including labs. I study EEE and web development.', lines.join(' '));
  assert.deepEqual(given.missing, []);
});

test('course labels and actual subject names are distinguished from generic practice reminders', () => {
  const result = review('Study plan for six hours', 'Daily practice. Regular revision. Module: History. Algebra practice.');
  assert.deepEqual(result.conditions.map(c => c.evidence), ['Module: History.', 'Algebra practice.']);
  assert.doesNotMatch(result.missing.join(' '), /daily|regular/i);
  assert.deepEqual(review('How many hours do people study?', 'Some study for two hours.').missing, []);
});

test('retains original timed practice slots in prose and plain or Markdown tables', () => {
  const question = 'How can I study 10 hours each day?';
  const prose = 'Count classes and labs toward the ten hours, or it becomes a 15-hour day. ' +
    'Spend 7 to 9 on your hardest subject, core EEE circuits. Use 10 to 3 for classes and labs. ' +
    'Reserve 5 to 7 for web development practice. Revise from 8 to 9. Protect your sleep.';
  const result = review(question, prose);
  assert.match(result.missing.join(' '), /EEE circuits.*web development/i);
  assert.equal(result.conditions.at(-1).evidence, 'Reserve 5 to 7 for web development practice.');
  assert.deepEqual(result.assumptions, []);
  for (const line of ['6:00–8:00 Web development practice', '| 7 AM – 9 AM | Spanish practice | 2h |']) {
    const table = review(question, 'Time | Activity\n' + line + '\n8:00–9:00 Daily practice');
    assert.deepEqual(table.conditions.map(row => row.evidence), [line]);
    assert.match(table.missing.join(' '), /web development|Spanish/i);
  }
});

test('names an explicit missing prerequisite without adding a new editable fact', () => {
  const answer = 'That depends on your operating system.';
  const result = review('Which file do I download?', answer);
  assert.deepEqual(result.assumptions, []);
  assert.equal(result.conditions[0].evidence, answer);
  assert.match(result.missing[0], /operating system/);
  assert.deepEqual(review('My operating system is Linux.', answer).missing, []);
});

test('general review keeps actual wording, conditions and follow-up questions separate', () => {
  const reply = 'Sure!\n## Materials\n- **Glass** is brittle.\nIf it cracks, stop using it.\nWhich material do you have?';
  const result = review('How can I make a vase?', reply);
  assert.ok(result.overview.includes('**Glass** is brittle.'));
  assert.deepEqual(result.conditions.map(item => item.evidence), ['If it cracks, stop using it.']);
  assert.deepEqual(result.missing, ['Which material do you have?']);
  assert.deepEqual(result.claims.map(item => item.evidence), ['**Glass** is brittle.']);
  assert.deepEqual(result.assumptions, []);
});

test('legal and financial claims stay attributed to the answer', () => {
  const legal = 'The landlord must give 30 days of notice.';
  const result = review('Can my landlord evict me?', legal);
  assert.equal(result.claims[0].evidence, legal);
  assert.match(result.missing.join(' '), /country|state/);
  assert.deepEqual(review('Can my landlord evict me in California?', legal).missing, []);
  const money = 'This fund pays 7% interest.';
  const investment = review('Should I invest in this fund?', money);
  assert.equal(investment.claims[0].evidence, money);
  assert.match(investment.missing.join(' '), /when.*risk/i);
  assert.deepEqual(review('What is an index fund?', money).missing, []);
});

test('keeps validated prior findings, attribution and classifications without duplication or mutation', () => {
  const question = 'How should I study?';
  const answer = 'As a beginner, start small. Spacing improves recall by 25%. If necessary, rest.';
  const prior = analyzeLocally(question, answer);
  prior.overview = 'The reply suggests starting small.';
  prior.conditions = [{text:'Rest as needed', evidence:'If necessary', reason:'Rest is conditional.'}];
  prior.missing = ['What is your goal?'];
  const original = structuredClone(prior);
  const result = offlineReview(question, answer, prior);
  assert.deepEqual(prior, original);
  assert.deepEqual(result, original);
});

test('limits excerpts, skips fenced code and never glues together clipped ends', () => {
  const code = '\x60\x60\x60\nA cat is a bird.\n\x60\x60\x60\n';
  const end = 'Water is a liquid at room temperature.';
  const result = review('Describe water.', code + '🌊'.repeat(20000) + '\n' + end + ' ' + end);
  assert.ok(!result.overview.includes('cat'));
  assert.deepEqual(result.claims.map(row => row.evidence), [end]);
  assert.equal(result.conditions.length, 0);
  assert.deepEqual(offlineReview('How?', 'Take 10 minutes. Try again.').claims, []);
});

test('a question about telling whether I have a condition asks for a personal judgment', () => {
  const answer = 'Fatty liver often has no noticeable symptoms.';
  for (const wording of ['Can I tell if I have it?', 'How do I know whether I have it?']) {
    const reviewResult = review('What are the symptoms of fatty liver? ' + wording, answer);
    assert.match(reviewResult.overview,/cannot establish whether you have fatty liver/);
    assert.match(reviewResult.missing.join(' '),/assessment|tests/);
    assert.deepEqual(reviewResult.assumptions,[]);
  }
});
