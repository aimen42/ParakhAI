import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localVerify} from '../lib/local-verify.js';

const app = {
  question:'Build an app to track shared expenses.',
  answer:'Use React Native for the frontend. Build an Android app. Publish to the App Store.'
};
const investment = {question:'Recommend an investment strategy.', answer:'Invest monthly for the next 20 years.'};

test('one platform question links the choices that would have to change together', () => {
  const {raw} = localVerify(app);
  assert.equal(raw.candidates.length,1);
  const [root] = raw.candidates;
  assert.equal(root.key,'platform');
  assert.equal(root.allow_delegation,true);
  assert.match(root.question,/where/i);
  assert.doesNotMatch(root.question,/React Native/i);
  assert.deepEqual(root.affected_decisions,['D1','D2','D3']);
  assert.ok(app.answer.includes(root.evidence_from_draft));
  assert.ok(raw.decisions.every(d => app.answer.includes(d.draft_evidence) && d.classification === 'ASSUMED'));
  assert.ok(root.material_difference && root.original_scenario !== root.alternative_scenario);
});

test('no questions for specified or delegated platforms, conditional examples or code fragments', () => {
  for (const question of ['Build a mobile app.', 'Build an app. Choose the best platform.', 'How does React Native work?'])
    assert.deepEqual(localVerify({...app,question}).raw.candidates,[]);
  for (const answer of ['If you need a mobile app, build it with React Native.', 'Do not use React Native.', 'Use React Native for Web.',
    'Choose a variable name.', 'Example: build an Android app.', '```\nBuild an Android app.\n```'])
    assert.deepEqual(localVerify({...app,answer}).raw.candidates,[]);
});

test('clarifications, rejections and delegation stop repeated questions, while a corrected target changes the advice', () => {
  const entry = {key:'platform',value:'Web browser'};
  for (const mode of ['corrected','confirmed','rejected','skipped','delegated']) {
    const {raw,answer} = localVerify(app,[{...entry,mode}]);
    assert.deepEqual(raw.candidates,[]);
    if (mode === 'confirmed' || mode === 'corrected') {
      assert.match(answer,/host the app at a URL/i);
      assert.doesNotMatch(answer,/React Native/);
      assert.match(raw.verified_context[0],/Web browser/);
    } else assert.deepEqual(raw.verified_context,[]);
    assert.equal(raw.delegated_decisions.length, mode === 'delegated' ? 1 : 0);
  }
});

test('a long financial commitment warrants one liquidity question when the horizon is unknown', () => {
  const {raw} = localVerify(investment);
  assert.deepEqual(raw.candidates.map(c=>c.key),['investment_horizon']);
  assert.equal(raw.candidates[0].allow_delegation,false);
  assert.equal(raw.candidates[0].evidence_from_draft,investment.answer);
  for (const question of ['Invest my savings for 20 years.', 'How should I invest my emergency fund?', 'Explain compound interest.'])
    assert.deepEqual(localVerify({...investment,question}).raw.candidates,[]);
  assert.deepEqual(localVerify({...investment,answer:'If you can wait, invest for 20 years.'}).raw.candidates,[]);
});

test('only material purchasing and planting requirements survive personal detail extraction', () => {
  const farm = {question:'What should I plant on my farm?',answer:'For your large irrigated farm, grow rice.'};
  const laptop = {question:'What laptop should I buy?',answer:'With your budget of $900, buy the XPS.'};
  assert.deepEqual(localVerify(farm).raw.candidates.map(c=>c.key),['irrigation']);
  assert.deepEqual(localVerify(laptop).raw.candidates.map(c=>c.key),['purchase_budget']);
  assert.deepEqual(localVerify({...farm,question:'What should I plant on a rain-fed farm?'}).raw.candidates,[]);
  assert.deepEqual(localVerify({...laptop,question:'Which laptop should I buy for $900?'}).raw.candidates,[]);
  assert.deepEqual(localVerify({question:'Write my first program.',answer:'As a beginner, start with x.'}).raw.candidates,[]);
});

test('medical facts get an independent verification request and no invented personal questions', () => {
  const turn = {question:'What are the symptoms of fatty liver? Do I have it?',
    answer:'Fatty liver often causes no symptoms. Some people report fatigue.'};
  const {raw,answer} = localVerify(turn);
  assert.deepEqual(raw.candidates,[]);
  assert.equal(raw.external_verification_required.length,2);
  assert.ok(raw.decisions.every(d=>d.classification === 'UNSUPPORTED_FACT'));
  assert.match(answer,/cannot establish whether you have fatty liver/);
});

test('recalculate a timetable without asking the reader to do arithmetic', () => {
  const {raw,answer} = localVerify({question:'I want to study 5 hours every day.',
    answer:'07:00-09:30 Study\n09:30-10:00 Breakfast\n10:00-13:00 Study'});
  assert.deepEqual(raw.candidates,[]);
  assert.match(answer,/5 h 30 min, 30 min over your goal/);
});

test('no draft means no purported observations', () => {
  const {raw,answer} = localVerify({question:'Design an app.'});
  assert.deepEqual(raw.decisions,[]);
  assert.deepEqual(raw.candidates,[]);
  assert.match(answer,/prospective/i);
});

test('current requirements outrank old choices and stale history cannot settle the platform', () => {
  const record = {key:'platform',mode:'confirmed',value:'Mobile app'};
  const {raw,answer} = localVerify({...app,question:'Build a browser-based app to share expenses.'},[record]);
  assert.deepEqual(raw.candidates,[]);
  assert.deepEqual(raw.explicit_requirements,['browser-based app']);
  assert.equal(raw.decisions[0].classification,'CONTRADICTORY');
  assert.match(answer,/host the app at a URL/i);
  for (const update of [{stale:true},{superseded:true},{contradictory:true},{value:'   '}]) {
    assert.equal(localVerify(app,[{...record,...update}]).raw.candidates.length,1);
  }
});

test('verification engine routes local evidence without exposing secondary choices', async () => {
  const {buildReport} = await import('../lib/verification.js');
  for (const turn of [app, investment]) {
    const report = buildReport(localVerify(turn).raw,turn);
    assert.equal(report.next_action,'ASK_USER');
    assert.equal(report.clarification_questions.length,1);
    assert.equal(report.detected_assumptions[0].counterfactual_analysis.validation_type,'estimated');
  }
  const turn = {question:'What are the symptoms?',answer:'Fatty liver often has no symptoms.'};
  const report = buildReport(localVerify(turn).raw,turn);
  assert.equal(report.next_action,'VERIFY_EXTERNALLY');
  assert.equal(report.display_message,'No preliminary assumptions made.');
  assert.deepEqual(report.clarification_questions,[]);
});
