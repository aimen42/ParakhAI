import test from 'node:test';
import assert from 'node:assert/strict';
import {forgetFact, rememberFacts} from '../panel/history.js';

const conversation = 'chatgpt.com:c/test';
const key = 'facts:' + conversation;
const german = {id:'a1', text:'Ich lerne Deutsch.', category:'language', confidence:'green'};
const english = {id:'a1', text:'I study at home.', category:'location', confidence:'red'};

function storage(record) {
  const data = {[key]:record};
  return {
    async get(name) { return {[name]:structuredClone(data[name])}; },
    async set(changes) { Object.assign(data, structuredClone(changes)); },
    get record() { return data[key]; }
  };
}

test('applying a different review keeps earlier facts separate and saves only confirmed fields', async () => {
  const area = storage({conversation, rows:[german], rejected:['full time']});
  const rows = [{...english, reason:'Old review', evidence:'Old quote', saved:true}];
  await rememberFacts(area, key, conversation, rows, ['Night classes.']);
  assert.deepEqual(area.record.rows, [german, {...english, id:'a1-2', confidence:'green'}]);
  assert.deepEqual(area.record.rejected, ['full time', 'night classes']);
  assert.equal(rows[0].confidence, 'red');
  assert.equal(rows.length, 1);
});

test('forgetting a fact survives a later Apply and leaves unrelated dismissals intact', async () => {
  const area = storage({conversation, rows:[german], rejected:['full time']});
  await forgetFact(area, key, conversation, '  Ich lerne   DEUTSCH ');
  await rememberFacts(area, key, conversation, [english], []);
  assert.deepEqual(area.record.rows, [{...english, confidence:'green'}]);
  assert.deepEqual(area.record.rejected, ['full time']);
});

test('concurrent Apply and Forget cannot undo each other', {skip:!globalThis.navigator?.locks}, async () => {
  const area = storage({conversation, rows:[german], rejected:[]});
  await Promise.all([
    forgetFact(area, key, conversation, german.text),
    rememberFacts(area, key, conversation, [english], ['Full time'])
  ]);
  assert.deepEqual(area.record, {conversation, rows:[{...english, confidence:'green'}], rejected:['full time']});
});

test('dropping a saved fact removes it, while a kept variant overrides a dismissal', async () => {
  const area = storage({conversation, rows:[german], rejected:['full time', 'i study at home']});
  await rememberFacts(area, key, conversation,
    [english, {...english, text:'I study at HOME'}], [german.text, english.text]);
  assert.deepEqual(area.record.rows, [{...english, confidence:'green'}]);
  assert.deepEqual(area.record.rejected, ['full time', 'ich lerne deutsch']);
});

test('a reused temporary tab key cannot mix conversations or erase a newer fact on Forget', async () => {
  const area = storage();
  const temporary = 'temporary:42';
  await rememberFacts(area, temporary, 'first', [german], ['Old guess']);
  await rememberFacts(area, temporary, 'second', [english], []);
  await forgetFact(area, temporary, 'first', english.text);
  assert.deepEqual((await area.get(temporary))[temporary], {
    conversation:'second', rows:[{...english, confidence:'green'}], rejected:[]
  });
});

test('only the last 200 rejected keys persist when no rows are kept', async () => {
  const area = storage();
  const guesses = Array.from({length:201}, (_, index) => 'guess ' + index);
  await rememberFacts(area, key, conversation, [], guesses);
  assert.deepEqual(area.record, {conversation, rows:[], rejected:guesses.slice(1)});
});

test('storage errors reach the caller so the panel can offer a retry', async () => {
  const area = storage({conversation, rows:[german]});
  area.set = async () => { throw new Error('quota'); };
  await assert.rejects(forgetFact(area, key, conversation, german.text), /quota/);
  await assert.rejects(rememberFacts(area, key, conversation, [english], []), /quota/);
});
