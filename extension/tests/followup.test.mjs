import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyTurn} from '../lib/review.js';
test('second and third train turns ask only for the fields still missing',async t=>{
 const mock=t.mock.method(globalThis,'fetch',()=>{throw Error('offline')});
 const answer='GNWL 126. 3A class. 28 December. Once you confirm the train number and route, I can give you a much more meaningful assessment.';
 async function run(question,value){
  const state={handoff:true,round:0,turn:{question,answer}};
  const result=await verifyTurn(state,[{key:'train_trip',mode:'corrected',value}],[],false,new AbortController().signal);
  return result.report.clarification_questions.map(q=>q.question).join('');
 }
 assert.match(await run('GNWL 126','28 December'),/train number and route/);
 assert.match(await run('12203','28 December'),/route/);
 assert.doesNotMatch(await run('12203','28 December'),/train number/);
 assert.equal(await run('Patna to Delhi','12203'),'');
 assert.equal(mock.mock.callCount(),0);
});
