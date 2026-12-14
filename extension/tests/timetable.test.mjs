import {test} from 'node:test';
import assert from 'node:assert/strict';
import {studyTotal, duration} from '../lib/timetable.js';
const question = 'I want to study 10 hours a day';
const rows = ['7:00–9:30\tHardest subject (core EEE: circuits, maths)',
  '9:30–10:00\tBreakfast, break','10:00–12:30\tSecond subject or classes',
  '12:30–2:00\tLunch and rest','2:00–4:30\tProblem solving, assignments, labs',
  '4:30–6:00\tExercise, free time','6:00–8:00\tWeb development practice',
  '8:00–9:00\tDinner','9:00–10:00\tRevise the day without looking at notes','11:00\tSleep'];

test('recalculates the study schedule including revision and labs, excludes meals and exercise',()=>{
  const result=studyTotal(question,rows.join('\n'));
  assert.deepEqual(result.blocks.map(row=>row.minutes),[150,150,150,120,60]);
  assert.ok(result.blocks.every(row=>rows.includes(row.text)));
  assert.equal(result.target,600);
  assert.equal(duration(result.minutes),'10 h 30 min');
  assert.equal(duration(result.minutes-result.target),'30 min');
});

test('explicit AM and PM, markdown tables, and 24-hour times are handled',()=>{
  const q='Plan a 4-hour study day.';
  for (const table of ['| 9:00 AM – 11:00 AM | Study |\n| 2:00 PM - 4:00 PM | Revision |',
    '9:00 – 11:00 AM\tStudy session 1\t2 hours\n2:00 – 4:00 PM\tStudy Session 2',
    '09:00-11:00 Study\n14:00 to 16:00 Revision']) {
    assert.equal(studyTotal(q,table).minutes,240);
  }
});

test('ambiguous schedules are never assigned a total',()=>{
  const lines='7:00-9:00 Math\n9:00-11:00 Practice';
  for (const extra of ['\n10:00-11:30 Math','\n11:00-12:00 Errands','\n11:00-12:00 Lunch or study','\n11:00-12:00 Optional review']) {
    assert.equal(studyTotal(question,lines+extra),undefined);
  }
  for (const q of ['How much sleep in 10 hours?', 'Study 10 hours per week', 'Study for 2 hours or 3 hours?', 'Study more', 'Plan my study day with 8 hours of sleep.']) {
    assert.equal(studyTotal(q,lines),undefined);
  }
});
