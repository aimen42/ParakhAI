import assert from 'node:assert/strict';
import test from 'node:test';
import {priorityScore,buildReport,questionMeta} from '../lib/verification.js';

const question = 'Build a calendar application.';
const mobile = 'Use React Native for iOS and Android.';
const deploy = 'Publish the app in the app stores.';
const turn = {question,answer:mobile+' '+deploy};
const scores = {impact:9,uncertainty:9,risk:5,rework:9,user_resolvability:10,question_friction:1};
const platform = {
  key:'target_platform', assumption:'The calendar must run as a mobile application.',
  category:'SCOPE', evidence_from_draft:mobile, support_from_user_prompt:'calendar application',
  dependency_type:'inferred', is_root_assumption:true, affected_decisions:['D1','D2'],
  alternative_interpretations:['A web calendar'], consequence_if_wrong:'The release plan would change.',
  original_scenario:'Ship an installed app.', alternative_scenario:'Offer the calendar in a browser.',
  difference_in_outcome:'A web app uses a URL and browser navigation.', material_difference:true,
  scores, resolution:'ASK_USER', essential:false, question:'Where should the calendar run?',
  options:['Mobile app','Web app','Both'],why_it_matters:'This changes the interface and release plan.',
  allow_delegation:true
};
const decision = (id,evidence) => ({
  decision_id:id,decision:evidence, draft_evidence:evidence,supporting_evidence:[], classification:'ASSUMED'
});
const base = {
  user_intent:'Build a calendar',explicit_requirements:['Calendar application'],verified_context:[],
  delegated_decisions:[],decisions:[decision('D1',mobile),decision('D2',deploy)],
  candidates:[platform],external_verification_required:[],safe_defaults:[],answer_generator_instructions:'Rebuild for the selected platform.'
};
const review = patch => buildReport({...base,candidates:[{...platform,...patch}]},turn);

function noQuestions(result,route) {
  assert.deepEqual(result.clarification_questions,[]);
  assert.equal(result.requires_user_input,false);
  assert.equal(result.has_meaningful_assumptions,false);
  assert.equal(result.meaningful_assumption_count,0);
  assert.equal(result.display_message,'No preliminary assumptions made.');
  assert.notEqual(result.next_action,'ASK_USER');
  if (route) assert.equal(result.next_action,route);
}

test('priority uses all six weights, clamps the score, and subtracts friction',()=>{
  assert.equal(priorityScore(scores),8.15);
  assert.equal(priorityScore({question_friction:10}),0);
  assert.equal(priorityScore({...scores,impact:10,uncertainty:10,risk:10,rework:10,question_friction:0}),10);
  assert.equal(priorityScore({impact:1}),0.35);
  assert.equal(priorityScore({risk:1}),0.2);
  assert.equal(priorityScore({uncertainty:1}),0.2);
  assert.equal(priorityScore({user_resolvability:1}),0.1);
  assert.equal(priorityScore({rework:1}),0.15);
  assert.equal(priorityScore({impact:10,question_friction:10}),2);
  assert.equal(priorityScore({risk:Infinity,impact:NaN}),0);
});

test('audit identifies a single root with both downstream decisions and an estimated comparison',()=>{
  const raw=structuredClone(base);
  raw.next_action='PROCEED_DIRECTLY';
  raw.candidates[0].validation_type='tested';
  raw.candidates[0].priority_score=0;
  raw.candidates[0].scratchpad='must not leak';
  const copy=structuredClone(raw);
  const result=buildReport(raw,turn);
  assert.deepEqual(raw,copy);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),result);
  assert.ok(!JSON.stringify(result).includes('must not leak'));
  assert.equal(result.reverse_engineering.analysis_type,'observable_response_analysis');
  assert.equal(result.next_action,'ASK_USER');
  assert.equal(result.display_message,'Preliminary assumptions requiring clarification');
  assert.equal(result.requires_user_input,true);
  assert.equal(result.has_meaningful_assumptions,true);
  assert.equal(result.meaningful_assumption_count,1);
  const item=result.detected_assumptions[0];
  assert.equal(item.counterfactual_analysis.validation_type,'estimated');
  assert.equal(item.priority_score,8.15);
  assert.deepEqual(item.affected_decisions,['D1','D2']);
  assert.deepEqual(result.reverse_engineering.decisions.map(d=>d.dependent_assumptions),[['A1'],['A1']]);
  assert.deepEqual(result.clarification_questions,[{
    question_id:'Q1',resolves_assumptions:['A1'],question:platform.question,
    options:[...platform.options,'Let AI decide'],why_it_matters:platform.why_it_matters,required:false
  }]);
  assert.deepEqual(questionMeta(raw,result.clarification_questions[0]),{key:platform.key,allow_delegation:true});
});

test('reject fabricated, stitched and dangling evidence while preserving source ids',()=>{
  const input = {...turn,answer:turn.answer.replace('React Native','React\n\tNative')};
  const raw = {...base,decisions:[...base.decisions,decision('D3','Fabricated passage.')],candidates:[
    {...platform,evidence_from_draft:'Deploy with cloud services.'},
    {...platform,evidence_from_draft:'React Native … Android.'},
    {...platform,affected_decisions:['D3']},
    {...platform,affected_decisions:['D3','D1','D1'],support_from_user_prompt:'iOS',evidence_from_draft:'React Native'}
  ]};
  const report=buildReport(raw,input);
  assert.deepEqual(report.discarded_assumptions,['A1','A2','A3']);
  assert.equal(report.reverse_engineering.decisions.length,2);
  assert.equal(report.detected_assumptions.length,1);
  const item=report.detected_assumptions[0];
  assert.equal(item.assumption_id,'A4');
  assert.equal(item.support_from_user_prompt,'');
  assert.deepEqual(item.affected_decisions,['D1']);
  assert.deepEqual(report.clarification_questions[0].resolves_assumptions,['A4']);
  assert.equal(questionMeta(raw,report.clarification_questions[0]).key,platform.key);
  noQuestions(buildReport(base,{...turn,answer:'The recommendations have changed.'}));
});

test('prospective mode never attributes a quote or observation to an absent draft',()=>{
  const raw={...base,candidates:[{...platform,dependency_type:'observed'}]};
  const report=buildReport(raw,{question,answer:''});
  assert.equal(report.reverse_engineering.analysis_type,'prospective_assumption_analysis');
  assert.ok(report.reverse_engineering.decisions.every(d=>d.draft_evidence===''));
  assert.equal(report.detected_assumptions[0].evidence_from_draft,'');
  assert.equal(report.detected_assumptions[0].dependency_type,'inferred');
});

test('invalid, ungrounded, immaterial and non-root questions do not interrupt the user',()=>{
  for (const patch of [
    {category:'UNKNOWN'},{material_difference:false},{is_root_assumption:false},{affected_decisions:[]},
    {alternative_scenario:''},{difference_in_outcome:''},{alternative_scenario:platform.original_scenario},
    {question:''},{why_it_matters:''},{key:''},{resolution:'ASK_ANYWAY'}, {scores:null},
    {scores:{...scores,risk:11}},{scores:{...scores,impact:0}},{scores:{...scores,user_resolvability:0}},
    {scores:{...scores,uncertainty:0}}, {evidence_from_draft:''}, {assumption:''}
  ]) noQuestions(review(patch));
  noQuestions(buildReport({candidates:[null,{},'junk'],decisions:[null,{}]},turn),'PROCEED_DIRECTLY');
  noQuestions(buildReport({...base,candidates:[],next_action:'ASK_USER',display_message:'Question?'},turn),'PROCEED_DIRECTLY');
});

test('evidence classification and model filter can veto even high priorities',()=>{
  for (const [label,route] of [
    ['EXPLICIT','PROCEED_DIRECTLY'],['INFERRED','PROCEED_DIRECTLY'],['SUPPORTED','PROCEED_DIRECTLY'],
    ['DEFAULT','PROCEED_WITH_DEFAULTS'],['DELEGATED','PROCEED_DIRECTLY'],
    ['UNSUPPORTED_FACT','VERIFY_EXTERNALLY'],['CONTRADICTORY','REGENERATE_ANSWER']
  ]) {
    const data={...base,decisions:base.decisions.map(d=>({...d,classification:label}))};
    noQuestions(buildReport(data,turn),route);
  }
  for (const resolution of ['USE_DEFAULT','ALREADY_KNOWN','DELEGATED','DISCARD','CONDITIONAL','VERIFY_EXTERNALLY']) {
    noQuestions(review({resolution}));
  }
  noQuestions(review({category:'DEFAULT'}),'PROCEED_WITH_DEFAULTS');
  noQuestions(review({category:'FACTUAL'}),'VERIFY_EXTERNALLY');
  noQuestions(review({category:'DELEGATED_DECISION'}));
  noQuestions(buildReport({...base,candidates:[],external_verification_required:['Check release dates.']},turn),'VERIFY_EXTERNALLY');
});

test('a reasonably consequential omission is labeled and anchored to the actual draft',()=>{
  const output=review({dependency_type:'omission',assumption:'Offline access is unaddressed.',
    original_scenario:'Use an online connection.',alternative_scenario:'Work without connectivity.'});
  assert.equal(output.detected_assumptions[0].dependency_type,'omission');
  assert.equal(output.requires_user_input,true);
  noQuestions(review({dependency_type:'omission',evidence_from_draft:'There is no offline mode.'}));
});

test('no repeat for prior confirmation, correction, rejection, delegation or skip',()=>{
  for (const mode of ['confirmed','corrected','rejected','delegated','skipped']) {
    const value = {mode,key:' Target-platform ',value:'Browser'};
    noQuestions(buildReport(base,turn,[value]));
    noQuestions(buildReport(base,turn,[{...value,key:'renamed',question:'Where should the CALENDAR run'}]));
    noQuestions(buildReport(base,turn,[{...value,key:'renamed',assumption:platform.assumption}]));
    assert.equal(buildReport(base,turn,[{...value,key:'other_platform'}]).requires_user_input,true);
    assert.equal(buildReport(base,turn,[{...value,stale:true}]).requires_user_input,true);
  }
  noQuestions(buildReport(base,{...turn,question:platform.assumption+' '+question}));
  noQuestions(buildReport({...base,verified_context:[platform.assumption]},turn));
  noQuestions(buildReport({...base,explicit_requirements:[platform.assumption]},turn));
  noQuestions(buildReport({...base,delegated_decisions:[platform.question]},turn));
});

test('duplicates collapse to a root and combine decision edges, options respect delegation',()=>{
  const result=buildReport({...base,candidates:[
    {...platform,affected_decisions:['D1'],allow_delegation:false,options:['Mobile','Mobile','Let AI decide','Web']},
    {...platform,affected_decisions:['D2'],question:'Which platform?',assumption:'Mobile client needed.'},
    {...platform,key:'target',question:'Where should the calendar run',affected_decisions:['D1']},
    {...platform,key:'framework',is_root_assumption:false,question:'Do you want React Native?'}
  ]},turn);
  assert.equal(result.clarification_questions.length,1);
  assert.deepEqual(result.clarification_questions[0].options,['Mobile','Web']);
  assert.deepEqual(result.detected_assumptions[0].affected_decisions,['D1','D2']);
  assert.ok(result.reverse_engineering.decisions[1].dependent_assumptions.includes('A1'));
});

test('boundary scores and serious safety exceptions require material changes and a user decision',()=>{
  const all = score => ({impact:score,uncertainty:score,risk:score,rework:score,user_resolvability:score,question_friction:0});
  noQuestions(review({scores:all(3.9)}),'PROCEED_DIRECTLY');
  noQuestions(review({scores:all(4)}),'PROVIDE_CONDITIONAL_ANSWER');
  noQuestions(review({scores:all(6.99)}),'PROVIDE_CONDITIONAL_ANSWER');
  assert.equal(review({scores:all(7)}).requires_user_input,true);
  const critical = {category:'RISK',scores:{...all(4),risk:10},essential:true};
  assert.equal(review(critical).clarification_questions[0].required,true);
  noQuestions(review({...critical,material_difference:false}));
  noQuestions(review({...critical,resolution:'ALREADY_KNOWN'}));
});

test('rank by necessity and impact, omit extra optional questions, preserve truly necessary ones',()=>{
  const candidates=[0,1,2,3,4].map(i=>({...platform,key:'constraint_'+i,assumption:'Constraint '+i,
    question:'Question '+i+'?',scores:{...scores,rework:6+i}}));
  const report=buildReport({...base,candidates},turn);
  assert.deepEqual(report.clarification_questions.map(row=>row.question),['Question 4?','Question 3?','Question 2?']);
  assert.equal(report.meaningful_assumption_count,3);
  assert.equal(report.detected_assumptions[0].resolution,'CONDITIONAL');
  const more=buildReport({...base,candidates:candidates.map(c=>({...c,essential:true}))}, turn);
  assert.equal(more.meaningful_assumption_count,5);
});
