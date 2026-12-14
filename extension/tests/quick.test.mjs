import assert from 'node:assert/strict';
import test from 'node:test';
import {quickReview} from '../lib/quick.js';
import {buildReport,questionMeta} from '../lib/verification.js';

const answer = [
  'Don’t cancel just yet, but I would recommend keeping a backup option.',
  'To estimate it properly, tell me these four things:',
  '1. Train number/name: Which Garib Rath?',
  '2. Journey date: When are you travelling?',
  '3. Current status: GNWL 126, RLWL 126, PQWL 126 or something else?',
  '4. Route: From which station to which station?',
  'I’ll assess the confirmation chances based on the route, class and waiting-list category.',
  'You can also check the official Indian Railways PNR status.'
].join('\n');
function train(question, reply=answer) {
  const turn = {question,answer:reply};
  const result = quickReview(turn);
  assert.equal(result?.reason,'requested');
  assert.equal(result.answer,undefined);
  const report = buildReport(result.raw,turn);
  assert.deepEqual(report.discarded_assumptions,[]);
  for (const row of report.detected_assumptions) {
    assert.equal(row.dependency_type,'omission');
    assert.ok(reply.includes(row.evidence_from_draft));
  }
  const decisions = report.reverse_engineering.decisions;
  for (const row of decisions) assert.ok(reply.includes(row.draft_evidence));
  return Object.fromEntries(report.clarification_questions.map(q=>[questionMeta(result.raw,q).key,q.question]));
}

test('a train estimate uses quoted requests, preserving the supplied position',()=>{
  const q = train('What are my confirmation chances with WL 126 on Garib Rath?');
  assert.deepEqual(Object.keys(q),['train_trip','train_waitlist']);
  assert.match(q.train_trip,/train number, journey date, and route/);
  assert.match(q.train_waitlist,/waitlist code/);
  assert.doesNotMatch(JSON.stringify(q),/position|PNR|passenger|name|phone|class|126|GNWL/i);
});

test('suggest only codes in the reply when the user already supplied a position',()=>{
  const turn = {question:'Garib Rath, 126 waiting. What are the chances of confirmation?',answer};
  const result = quickReview(turn);
  const rows = buildReport(result.raw,turn).clarification_questions;
  assert.deepEqual(rows.find(q=>q.question.includes('code')).options,['GNWL','RLWL','PQWL']);
  const noPosition = {...turn,question:'I am waitlisted on Garib Rath. Will it clear?'};
  const incomplete = buildReport(quickReview(noPosition).raw,noPosition).clarification_questions;
  assert.deepEqual(incomplete.find(q=>q.question.includes('position')).options,[]);
});

test('ask only for missing trip and queue details, including in a single sentence',()=>{
  assert.deepEqual(train('Will GNWL126 clear on train 12909 from Mumbai to Delhi on 20 Dec?'),{});
  assert.deepEqual(train('Train 12909, NZM to BDTS, tomorrow. RLWL 14. Will it confirm?'),{});
  assert.deepEqual(train('Waiting list number is 126 on 12909 Delhi to Jaipur 20th December. Any chance?'),
    {train_waitlist:'Could you share the waitlist code?'});
  assert.deepEqual(train('What are my chances with WL 126 on 12909 from Delhi to Mumbai in two weeks?'),
    {train_waitlist:'Could you share the waitlist code?'});
  assert.deepEqual(train('Will GNWL 22 confirm from New Delhi to Jaipur on 31/12?',
    'Please provide the train number, travel date, current status, and route.'),
    {train_trip:'Could you share the train number?'});
  assert.deepEqual(train('WL 12, Garib Rath. What are the odds?', 'Please share the journey date and train number.'),
    {train_trip:'Could you share the train number and journey date?'});
});

test('no inference from background mentions, negations, unrelated waitlists or generic prompts',()=>{
  for (const turn of [
    {question:'My Garib Rath waiting list 21. Any chances?',answer:'It depends on the train number, journey date and route.'},
    {question:'My Garib Rath waiting list 21. Any chances?',answer:'Does the train number or journey date matter? Yes.'},
    {question:'My Garib Rath waiting list 21. Any chances?',answer:'Do not share your train number, journey date or route.'},
    {question:'What are the chances of clearing the college waitlist?',answer:'Can you share your current status and date of travel?'},
    {question:'What does GNWL mean?',answer},
    {question:'What are my chances?',answer},
    {question:'What is 2+2?',answer:''},
    {question:'',answer}
  ]) assert.equal(quickReview(turn),null);
});

test('short objective questions take the local path without extra questions or an answer',()=>{
  for (const [question,answer] of [
    ['Hello!','Hi! How can I help you today?'],
    ['What is 7 × 6?', '42.'],
    ['Calculate 12 divided by 3.', '12 / 3 = 4.'],
    ['2+2','4'],
    ['Define recursion.', 'Recursion is when a function calls itself.'],
    ['What is photosynthesis?', 'It is the process that plants use to turn light energy into chemical energy.'],
    ['What does CPU stand for?', 'Central processing unit.'],
    ['How do I spell accommodation?', 'Accommodation.']
  ]) {
    const turn = {question,answer};
    const result = quickReview(turn);
    assert.equal(result?.reason,'basic',question);
    assert.equal(result.answer,undefined);
    assert.equal(buildReport(result.raw,turn).next_action,'PROCEED_DIRECTLY');
  }
});

test('short personal or consequential turns and answers with assumptions get normal review',()=>{
  for (const [question,answer] of [
    ['What is my BMI?', '25.'],
    ['What is legal?', 'It is legal.'],
    ['What is a safe dose?', '10 mg.'],
    ['What is fatty liver?', 'You probably have it.'],
    ['2 + 2?', 'Assuming you mean the standard system, 4.'],
    ['What is Java?', 'If you want to build an app, use Java.'],
    ['What is Java?', 'x'.repeat(601)],
    ['What is 2 + 2 and should I borrow that much?', '4.'],
    ['I want to study 10 hours a day', 'Start at 7AM.'],
    ['Can I retire?', 'Yes.'],
    ['Hello!', 'Hi, you should start investing now.']
  ]) assert.equal(quickReview({question,answer}),null,question);
});
