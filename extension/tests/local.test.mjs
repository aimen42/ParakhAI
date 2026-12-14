import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeLocally} from '../lib/local.js';
import {parseAnalysis} from '../lib/analysis.js';

const facts = (q, a) => analyzeLocally(q, a).assumptions.map(item => item.text);
const roadmap = 'My recommendation: Don’t chase 10 hours for the sake of the number. ' +
  'Build consistency first, then make 10 hours your normal productive day. Consistency over intensity.';

test('flags a personal time requirement only if the user did not specify that duration', () => {
  assert.deepEqual(facts('I want a study roadmap', roadmap), []);
  assert.deepEqual(facts('I want a study roadmap for ten hours per day', roadmap), []);
  assert.deepEqual(facts('I need a plan', 'You should study 10 hours a day.'), ['I can study 10 hours a day']);
  assert.deepEqual(facts('Help with exams', 'You must set aside 30 minutes each day.'), ['I can study 30 minutes a day']);
  assert.deepEqual(facts('Suggest a study plan', 'You need to study 6 hours per week.'), ['I can study 6 hours a week']);
  for (const goal of ['ten hours', '10 hours', '10h', '10-hour blocks']) {
    assert.deepEqual(facts('I want to study ' + goal + ' a day.', 'You should study ten hours a day.'), []);
  }
});

test('a chosen ten-hour goal, a sample timetable and generic tips are not personal guesses or claims', () => {
  const answer = 'Since you want to study ten hours every day, build a routine you can maintain.\n' +
    'Aim for 10 hours of actual focused study, excluding meals and breaks.\n' +
    '7:00 – 9:00 AM    Study Session 1    2 hrs\n9:00 – 9:30 AM    Breakfast / break    30 min\n' +
    'Take 15 minutes between sessions. Set aside 30 minutes each day. Study 6 hours per week.';
  assert.deepEqual(analyzeLocally('i want to study 10 hours a day', answer), {assumptions:[], claims:[]});
});

test('local badges distinguish explicit guesses from indirect requirements and retain exact source wording', () => {
  const direct = 'Since you’re a **beginner**, start small.';
  const indirect = 'You should study ten hours a day.';
  const result = analyzeLocally('What is a good study routine?', direct + ' ' + indirect);
  assert.deepEqual(result.assumptions.map(a => [a.basis, a.confidence, a.evidence]), [
    ['unsupported', 'red', direct], ['partial', 'amber', indirect]
  ]);
  assert.match(result.assumptions[0].reason, /beginner/i);
  assert.match(result.assumptions[1].reason, /availability/i);
  assert.deepEqual(result.claims, []);
});

test('a clear contradiction includes the exact question and answer excerpts', () => {
  const result = analyzeLocally('I’m not a beginner. What should I study?', 'As a beginner, start here.');
  assert.equal(result.assumptions.length, 1);
  const [item] = result.assumptions;
  assert.equal(item.basis, 'conflict');
  assert.equal(item.confidence, 'red');
  assert.equal(item.questionEvidence, 'I’m not a beginner');
  assert.equal(item.evidence, 'As a beginner, start here.');
  assert.deepEqual(facts('I am not a beginner in C++ but I am new to Java.', 'As a beginner, start here.'), []);
});

test('ignores examples, hypothetical or generic statements, questions, and negated advice', () => {
  for (const answer of [
    'Don’t chase 10 hours. Never study ten hours daily.',
    'Many students study 10 hours a day.',
    'If you live in Canada, check the provincial rules.',
    'For example, assume you own a tablet.',
    'As a beginner, I worked every day.',
    'Since you want to study, start by choosing a topic.',
    'Do you have a limited budget?',
    'Given your question, here are a few ideas.',
    'A large irrigated farm needs a watering plan.',
    'Set aside 8 hours a day for sleep.',
    'Start with one small project. Review your progress every week.',
    '```\nYou should study 10 hours a day.\n```'
  ]) {
    assert.deepEqual(analyzeLocally('Help me study', answer), {assumptions: [], claims: []}, answer);
  }
});

test('checks experience, location and budget against the question', () => {
  const answer = 'As a beginner, start small. Since you’re in India, choose a model within your ₹50,000 budget.';
  assert.deepEqual(facts('Which laptop?', answer), ['I am a beginner', 'I am based in India', 'My budget is ₹50,000']);
  assert.deepEqual(facts('I am a novice in India with 50000 INR to spend.', answer), []);
  assert.deepEqual(facts('My budget is limited.', 'Given your tight budget, start small.'), []);
  assert.deepEqual(facts('I live in the United States.', "You're based in the USA."), []);
});

test('separates farm context into editable items and keeps claims out of the facts', () => {
  const answer = 'For your large irrigated farm and cool climate, plant early. Apply 120 kg urea per acre.';
  const result = analyzeLocally('What should I plant?', answer);
  assert.deepEqual(result.assumptions.map(item => item.text), [
    'My farm is large', 'My farm is irrigated', 'My climate is cool'
  ]);
  assert.deepEqual(result.claims, [], 'A numerical instruction is not a factual assertion');
  assert.deepEqual(facts('I have a large farm with irrigation.', answer), ['My climate is cool']);
  assert.deepEqual(facts('I have two acres.', 'On your 2-acre rain-fed farm, plant millet.'), ['My farm is rain-fed']);
  assert.deepEqual(facts('Which crop?', 'On your 1-acre farm, plant millet.'), ['My farm is 1 acre']);
});

test('extracts short personal premises while excluding generic and already-stated premises', () => {
  const answer = 'Assuming you have reliable internet, try this course. I assume you know Python.';
  assert.deepEqual(facts('Where should I start?', answer), ['I have reliable internet', 'I know Python']);
  assert.deepEqual(facts('I know Python and have reliable internet.', answer), []);
  assert.deepEqual(facts('What is gravity?', 'Assuming a vacuum, the model is simpler.'), []);
});

test('a narrow measurable claim is quoted, never presented as verified', () => {
  const claim = 'Spacing sessions improves recall by 25%.';
  const answer = 'Take 10 minutes off. Allow 7 days for revision. ' + claim +
    ' Take notes. You might improve recall by 50%.';
  const result = analyzeLocally('How should I revise?', answer);
  assert.equal(result.claims.length, 1);
  const [entry] = result.claims;
  assert.deepEqual([entry.text, entry.evidence, entry.basis, entry.confidence, entry.needs_source],
    [claim, claim, 'unverified', 'amber', true]);
  assert.match(entry.reason, /cannot check/i);
});

test('bounds and deduplicates results, with unique ids and no false verification claims', () => {
  const snippets = Array.from('abcdefghij', letter => 'Assuming you have device ' + letter + ', use it.');
  const claims = Array.from({length: 8}, (_, index) => 'Compost increases yield by ' + (index + 1) + '%.');
  const all = [...snippets, ...claims].join(' ');
  const result = analyzeLocally('Help me get started.', all + ' ' + all);
  assert.equal(result.assumptions.length, 6);
  assert.equal(result.claims.length, 4);
  assert.equal(new Set(result.assumptions.map(item => item.id)).size, 6);
  assert.ok(result.assumptions.every(item => item.confidence === 'red' && item.basis === 'unsupported'));
  assert.ok([...result.assumptions, ...result.claims].every(item => all.includes(item.evidence) && item.reason));
  assert.deepEqual(parseAnalysis(JSON.stringify(result)), result);
  assert.deepEqual(facts('How?', 'You should study 2 hours a day. You should study 2 hours a day.'), ['I can study 2 hours a day']);
});
