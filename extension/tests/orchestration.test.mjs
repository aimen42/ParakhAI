// Exercise the actual report, local checker and regeneration contract. All
// requests are intercepted in this process and cannot reach the live service.
import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyTurn, resolveQuestions, correctionFor, mergeChoices} from '../lib/review.js';

const build = 'Build the app with React Native for iOS and Android.';
const release = 'Publish it to the App Store.';
const turn = {question:'Design an app to share grocery lists.',answer:build+' '+release};
const platform = {
  key:'platform',assumed_value:'Mobile app',assumption:'The list runs as a mobile app.',
  category:'SCOPE',dependency_type:'inferred',is_root_assumption:true,affected_decisions:['D1','D2'],
  evidence_from_draft:build,support_from_user_prompt:'',alternative_interpretations:['Browser'],
  original_scenario:'Use an installed app.',alternative_scenario:'Open the list in a browser.',
  consequence_if_wrong:'People without a phone could not open the list.',
  difference_in_outcome:'The interface and release channel change.',material_difference:true,
  scores:{impact:9,uncertainty:9,risk:6,rework:9,user_resolvability:10,question_friction:1},
  question:'Where will people open the list?',options:['Mobile app','Browser'],allow_delegation:true,
  why_it_matters:'The platform controls how the app is delivered.',essential:false,resolution:'ASK_USER'
};

function payload(candidates,answer='A web app can share a list by URL.',classification='ASSUMED') {
  const decisions=[build,release].map((source,i)=>({
    decision_id:'D'+(i+1),decision:source,draft_evidence:source,supporting_evidence:[],classification
  }));
  return {answer,raw:{decisions,candidates}};
}

function transport(t,...results) {
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push({url,...options,body:JSON.parse(options.body)});
    const response=results.shift();
    return response ? Response.json(response) : new Response(null,{status:503});
  });
  return requests;
}

function review(round=0,context=[],changes=[],local=false,selected=turn) {
  return verifyTurn({turn:selected,round,supplemental:''},context,changes,local,new AbortController().signal);
}

test('one essential follow-up is allowed, repeats and optional questions are suppressed, then the loop ends',async t=>{
  const sharing={...platform,key:'sharing',question:'Who can edit a list?',assumption:'Every participant may edit.',
    essential:true,allow_delegation:false,assumed_value:'Everyone',options:['Everyone','Only the owner']};
  const optional={...platform,key:'sync',question:'Should edits sync immediately?',assumption:'Updates sync immediately.'};
  const calls=transport(t,payload([platform]),payload([{...platform,essential:true},optional,sharing]),
    payload([{...optional,essential:true}],'Open the list by URL. Restrict edits to the owner.'));
  const first=await review();
  assert.equal(first.overview,'');
  assert.equal(first.report.clarification_questions.length,1);
  const firstAnswers=resolveQuestions({...first,round:0},[{question_id:'Q1',mode:'answered',value:'Browser'}]);
  const second=await review(1,[],firstAnswers);
  assert.deepEqual(second.report.clarification_questions.map(q=>q.question),[sharing.question]);
  assert.equal(second.meta.Q1.key,'sharing');
  assert.equal(second.overview,'');
  const secondAnswers=resolveQuestions({...second,round:1},[{question_id:'Q1',mode:'answered',value:'Only the owner'}]);
  const third=await review(2,firstAnswers,secondAnswers);
  assert.equal(third.report.display_message,'No preliminary assumptions made.');
  assert.deepEqual(third.report.clarification_questions,[]);
  assert.equal(third.overview,'Open the list by URL. Restrict edits to the owner.');
  assert.throws(()=>resolveQuestions({...second,round:2},[]),/complete/);
  assert.deepEqual(calls.map(c=>c.body.round),[0,1,2]);
  assert.deepEqual(calls[2].body.context,firstAnswers);
  assert.deepEqual(calls[2].body.changes,secondAnswers);
  for (const request of calls) {
    assert.equal(new URL(request.url).pathname,'/api/verify');
    assert.equal(request.method,'POST');
    assert.equal(request.credentials,'omit');
    assert.equal(request.redirect,'error');
    assert.equal(request.body.question,turn.question);
    assert.equal(request.body.answer,turn.answer);
  }
});

test('only a response value and a permitted mode can alter a trusted question',async t=>{
  transport(t,payload([platform]));
  const state={...await review(),round:0};
  const resolve=(mode,value)=>resolveQuestions(state,[{question_id:'Q1',mode,value,key:'fake',assumption:'fake'}])[0];
  const confirmed=resolve('answered','  mobile APP ');
  assert.deepEqual(confirmed,{key:'platform',assumption:platform.assumption,question:platform.question,mode:'confirmed',value:'mobile APP'});
  const corrected=resolve('answered','Browser');
  assert.equal(corrected.mode,'corrected');
  const delegated=resolve('delegated','forged answer');
  const rejected=resolve('rejected','forged answer');
  const skipped=resolve('answered','  ');
  assert.equal(skipped.mode,'skipped');
  assert.deepEqual(resolveQuestions(state,[]),[skipped]);
  assert.deepEqual(resolveQuestions(state,[{question_id:'missing',mode:'delegated'}]),[skipped]);
  for (const row of [skipped,delegated,rejected]) assert.equal(row.value,'');
  assert.throws(()=>resolve('confirmed','Browser'),/check the selected/);
  state.meta.Q1.allow_delegation=false;
  assert.throws(()=>resolve('delegated',''),/check the selected/);

  const draft=row=>correctionFor([row]);
  assert.match(draft(confirmed),/use my answer "mobile APP"/);
  assert.doesNotMatch(draft(confirmed),/Reconsider/);
  assert.match(draft(corrected),/Reconsider the premise.*mobile app.*\n.*use my answer "Browser"/);
  assert.match(draft(delegated),/Choose a suitable solution/);
  assert.match(draft(rejected),/Drop this premise and any choices that depend on it/);
  assert.match(draft(skipped),/Cover the relevant alternatives/);
  for (const row of [skipped,delegated,rejected]) assert.doesNotMatch(draft(row),/forged|use my answer/);
  const merged=mergeChoices([confirmed,{...delegated,key:'theme'}],[corrected]);
  assert.deepEqual(merged,[{...delegated,key:'theme'},corrected]);
  assert.match(correctionFor(merged,'Design a calendar.'),/^Please rebuild the answer to "Design a calendar"\./);
  assert.equal(confirmed.value,'mobile APP');
});

test('the newest sixteen distinct choices survive, even when a prior decision is revised',()=>{
  const prior=Array.from({length:16},(_,i)=>({key:'key'+i,value:'old'}));
  const changes=[{key:'key0',value:'new'},{key:'key16',value:'added'}];
  assert.deepEqual(mergeChoices(prior,changes),[...prior.slice(2),...changes]);
});

test('local-only mode resolves the supplied platform choice without any request',async t=>{
  const calls=transport(t);
  const first=await review(0,[],[],true);
  assert.equal(first.local,true);
  assert.equal(first.reason,'preference');
  assert.equal(first.report.clarification_questions.length,1);
  const changes=resolveQuestions({...first,round:0},[{question_id:'Q1',mode:'answered',value:'Web browser'}]);
  const revised=await review(1,[],changes,true);
  assert.equal(revised.report.requires_user_input,false);
  assert.match(revised.overview,/browser/i);
  assert.deepEqual(calls,[]);
});

test('a false equation fails the final audit and a local recalculation replaces it',async t=>{
  const calls=transport(t,payload([],'12 × 3 = 27.'));
  const result=await review(0,[],[],false,{question:'What is 12 times 3?',answer:'12 × 3 = 31.'});
  assert.equal(result.local,true);
  assert.equal(result.reason,'audit');
  assert.match(result.overview,/12 × 3 = 36/);
  assert.doesNotMatch(result.overview,/27/);
  assert.equal(result.report.requires_user_input,false);
  assert.equal(calls.length,1);
  assert.match(calls[0].body.checks[0],/12 × 3 = 36/);
});

test('an expensive default shared by two concrete native choices is rechecked as a single root',async t=>{
  const expensive={...platform,resolution:'USE_DEFAULT'};
  const cheap={...expensive,scores:{...platform.scores,rework:1}};
  const transportCalls=transport(t,payload([expensive],'Use a native installation.','DEFAULT'),
    payload([cheap],'Use a native installation.','DEFAULT'),payload([expensive],'Proceed.','DELEGATED'));
  const result=await review();
  assert.equal(result.local,undefined);
  assert.equal(result.report.clarification_questions.length,1);
  assert.equal(result.meta.Q1.key,'platform');
  assert.deepEqual(result.report.detected_assumptions[0].affected_decisions,['D1','D2']);
  assert.equal((await review()).report.requires_user_input,false);
  assert.equal((await review()).report.requires_user_input,false);
  assert.equal(transportCalls.length,3);
});
