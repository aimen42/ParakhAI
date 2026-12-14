import test from 'node:test';
import assert from 'node:assert/strict';
import {progressAfter,withDeadline} from '../lib/deadline.js';
import {verifyTurn} from '../lib/review.js';
import {chatMessage} from '../lib/chat-prompt.js';

const selected = {turn:{question:'Is this a good starting point?',answer:'Start with the core feature.'},
  round:0,handoff:true,supplemental:''};
const signal = new AbortController().signal;

test('progress notices distinguish complex commitments even in short replies',()=>{
  const plan = {question:'Design a shopping list app for a family. How should I build and distribute it?',
    answer:'Use React Native for iOS and Android. Create native push notifications. Publish the application to the Apple App Store and Google Play.'};
  assert.equal(progressAfter(selected.turn),4000);
  assert.equal(progressAfter({...selected.turn,question:'q'.repeat(400),answer:'a'.repeat(4000)}),4000);
  assert.equal(progressAfter({...selected.turn,question:'q'.repeat(401)}),10000);
  assert.equal(progressAfter({...selected.turn,answer:'a'.repeat(4001)}),10000);
  assert.equal(progressAfter(plan),10000);
  assert.equal(progressAfter({...selected.turn,question:'What symptoms should I watch for?'}),10000);
  assert.equal(progressAfter(selected.turn,'an earlier requirement'),10000);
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

test('a delayed JSON body stays online past 4, 10 and 30 seconds and stops the MV3 pulse on completion',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  let pulses=0;
  const chromeBefore=globalThis.chrome;
  globalThis.chrome={runtime:{getPlatformInfo:async()=>{pulses++;}}};
  t.after(()=>{if(chromeBefore)globalThis.chrome=chromeBefore;else delete globalThis.chrome;});
  const ready=Promise.withResolvers(), body=Promise.withResolvers();
  let request;
  const mock=t.mock.method(globalThis,'fetch',async(_,options)=>{
    request=options;
    return {ok:true,json:()=>{ready.resolve();return body.promise;}};
  });
  const waiting=verifyTurn(selected,[],[],false,signal);
  await ready.promise;
  assert.equal(request.headers.Accept,'application/json; wait=stream');
  t.mock.timers.tick(45000);
  assert.equal(request.signal.aborted,false);
  assert.equal(pulses,3);
  body.resolve({raw:{decisions:[],candidates:[]}});
  const result=await waiting;
  assert.ok(result.report);
  assert.equal(result.local,undefined);
  t.mock.timers.tick(100000);
  assert.equal(pulses,3);
  assert.equal(mock.mock.callCount(),1);
});

test('an interrupted stream cannot replace a newer review, even if its body later arrives',async t=>{
  const started=Promise.withResolvers(), response=Promise.withResolvers();
  const old=new AbortController();
  const mock=t.mock.method(globalThis,'fetch',async()=>({ok:true,json:()=>{started.resolve();return response.promise;}}));
  const first=verifyTurn(selected,[],[],false,old.signal);
  await started.promise;
  old.abort();
  await assert.rejects(first,{name:'AbortError'});
  mock.mock.mockImplementation(async()=>Response.json({raw:{decisions:[],candidates:[]}}));
  const next=await verifyTurn({...selected,turn:{question:'Can you suggest an alternative?',answer:'Try a smaller plan.'}},[],[],false,signal);
  assert.ok(next.report);
  response.resolve({error:'upstream_unavailable',status:502});
  assert.equal(next.local,undefined);
  assert.equal(mock.mock.callCount(),2);
});

test('late failures after headers keep distinct reasons and never count as a successful review',async t=>{
  for(const [status,reason] of [[429,'limit'],[504,'timeout'],[503,'service']]) {
    const mock=t.mock.method(globalThis,'fetch',async()=>new Response('  \n'+JSON.stringify({status,error:'error'})));
    const result=await verifyTurn(selected,[],[],false,signal);
    assert.equal(result.local,true);
    assert.equal(result.reason,reason);
    assert.equal(mock.mock.callCount(),1);
    mock.mock.restore();
  }
});
