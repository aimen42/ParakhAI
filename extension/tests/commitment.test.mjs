import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyTurn} from '../lib/review.js';

test('a framework capability does not establish the user’s platform or override an existing branch',async t=>{
  const turn={question:'I need a shared checklist application for my team. Plan its core features and architecture.',
    answer:'Build a React Native app with iOS and Android clients. Distribute through the App Store and Google Play.'};
  const [client,distribution] = turn.answer.split(/(?<=\.) /);
  const decision = (id,s,classification)=>({decision_id:id,decision:s,draft_evidence:s,classification,supporting_evidence:[]});
  const raw = {decisions:[decision('D1',client,'SUPPORTED'),decision('D2',distribution,'ASSUMED')],
    candidates:[{key:'platform',category:'SCOPE',resolution:'ASK_USER',assumption:'Mobile app stores.',
    evidence_from_draft:distribution,support_from_user_prompt:'',is_root_assumption:true,dependency_type:'inferred',
    material_difference:true,affected_decisions:['D1','D2'],original_scenario:'App stores',alternative_scenario:'Web browser',
    difference_in_outcome:'The client needs rebuilding.',question:'Which platform?',why_it_matters:'The client changes.',
    scores:{impact:8,uncertainty:4,risk:3,rework:7,user_resolvability:9,question_friction:2}}]};
  let answer='Distribute native clients through Apple and Google.';
  t.mock.method(globalThis,'fetch',async()=>Response.json({raw,answer}));
  const verify=async()=>verifyTurn({turn,supplemental:'',round:0},[],[],false,new AbortController().signal);
  const result = await verify();
  assert.equal(result.report.clarification_questions.length,1);
  assert.equal(result.report.detected_assumptions[0].affected_decisions.length,2);
  answer='Use a web browser for link access, or native apps for offline phone features.';
  assert.equal((await verify()).report.requires_user_input,false);
});

test('a repeated sentence is one decision and unrelated choices do not suppress distinct commitments',async t=>{
  const question='Design an app for a family.';
  const first = 'Use React Native for the client.';
  t.mock.method(globalThis,'fetch',async(url,options)=>Response.json({
    raw:{decisions:[],candidates:[]},answer:JSON.parse(options.body).answer
  }));
  const context = [{key:'theme',mode:'delegated',question:'Which theme?',assumption:'Light',value:''}];
  const verify=async answer=>verifyTurn({turn:{question,answer},supplemental:'',round:0},context,[],false,new AbortController().signal);
  assert.equal((await verify(first+' '+first)).report.requires_user_input,false);
  assert.equal((await verify(first+' Publish on the App Store.')).report.requires_user_input,true);
});
