import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewBudget,withDeadline} from '../lib/deadline.js';
import {verifyTurn} from '../lib/review.js';
import {chatMessage} from '../lib/chat-prompt.js';

const selected = {turn:{question:'Is this a good starting point?',answer:'Start with the core feature.'},
  round:0,handoff:true,supplemental:''};
const signal = new AbortController().signal;

test('brief and longer time limits distinguish complex commitments even in short replies',()=>{
  const plan = {question:'Design a shopping list app for a family. How should I build and distribute it?',
    answer:'Use React Native for iOS and Android. Create native push notifications. Publish the application to the Apple App Store and Google Play.'};
  assert.equal(reviewBudget(selected.turn),4000);
  assert.equal(reviewBudget({...selected.turn,question:'q'.repeat(400),answer:'a'.repeat(4000)}),4000);
  assert.equal(reviewBudget({...selected.turn,question:'q'.repeat(401)}),10000);
  assert.equal(reviewBudget({...selected.turn,answer:'a'.repeat(4001)}),10000);
  assert.equal(reviewBudget(plan),10000);
  assert.equal(reviewBudget({...selected.turn,question:'What symptoms should I watch for?'}),10000);
  assert.equal(reviewBudget(selected.turn,'an earlier requirement'),10000);
});

test('even a reader that ignores abort is bounded, and a new review cancels immediately',async()=>{
  let request;
  const stuck = input => {request = input;return new Promise(()=>{});};
  await assert.rejects(withDeadline(signal,15,stuck),{name:'TimeoutError'});
  assert.ok(request.aborted);
  const current = new AbortController();
  const pending = withDeadline(current.signal,10000,stuck);
  current.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.ok(request.aborted);
});

test('timeouts and unavailable service allow an immediate follow-up with extra details',async t=>{
  for (const [status,reason] of [[504,'timeout'],[429,'limit'],[503,'service']]) {
    const mock=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status}));
    const result = await verifyTurn(selected,[],[],false,signal);
    assert.equal(result.reason,reason);
    assert.equal(result.overview,undefined);
    const prompt=chatMessage({...selected,...result},[],'I have 5 hours.');
    assert.match(prompt,/I have 5 hours/);
    assert.equal(mock.mock.callCount(),1);
    mock.mock.restore();
  }
});

test('a local arithmetic prompt relays only reproducible calculation checks',async t=>{
  const mock=t.mock.method(globalThis,'fetch',()=>{throw Error('no network');});
  const state = {...selected,turn:{question:'What is 22 + 3?',answer:'22 + 3 = 17'}};
  const result = await verifyTurn(state,[],[],false,signal);
  assert.equal(result.quick,'basic');
  assert.equal(mock.mock.callCount(),0);
  assert.match(chatMessage({...state,...result},[]),/22 \+ 3 = 25/);
});

test('a service response supplies questions only and cannot inject the side answer into the chat',async t=>{
  const raw={decisions:[],candidates:[]};
  t.mock.method(globalThis,'fetch',async()=>Response.json({raw,answer:'REJECT_ME',sources:['REJECT_ME']}));
  const result=await verifyTurn(selected,[],[],false,signal);
  assert.equal(result.local,undefined);
  assert.deepEqual(Object.keys(result).sort(),['checks','meta','report']);
  assert.doesNotMatch(chatMessage({...selected,...result},[]),/REJECT_ME/);
});
