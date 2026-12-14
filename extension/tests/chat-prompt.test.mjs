import test from 'node:test';
import assert from 'node:assert/strict';
import {composePrompt} from '../lib/chat-prompt.js';
import {collectChecks} from '../lib/checks.js';

const current = {
  turn:{question:'Will my Garib Rath ticket confirm?', answer:'PRIVATE draft, what is your train number?'},
  supplemental:'PRIVATE context', overview:'PRIVATE generated answer',
  changes:[{key:'old',mode:'confirmed',value:'PRIVATE history'}],
  report:{
    verified_context:['PRIVATE history'], answer_generator_instructions:'PRIVATE instructions',
    reverse_engineering:{decisions:[{decision:'PRIVATE decision'}]},
    detected_assumptions:[{scores:{risk:8},assumption:'PRIVATE inference'}],
    external_verification_required:['PRIVATE claim']
  }
};

test('the reply contains the supplied trip details and asks the chat to estimate without fabricated odds', () => {
  const prompt = composePrompt(current, [
    {key:'train_trip', question:'Which train?', mode:'corrected', value:'12909 on 14 February, Bandra to Delhi'},
    {key:'train_waitlist', question:'Current status?', mode:'confirmed', value:'GNWL 126'}
  ]);
  assert.match(prompt, /12909 on 14 February, Bandra to Delhi/);
  assert.match(prompt, /GNWL 126/);
  assert.match(prompt, /chances of confirmation/);
  assert.match(prompt, /reliable data/);
  assert.doesNotMatch(prompt, /PRIVATE|\d+%|train_trip|scores|Garib Rath|Gemini|Parakh/);
  assert.ok(prompt.length < 350);
});

test('asking for train details alone does not change a fare question into a waitlist question', () => {
  const trip = [{key:'train_trip', mode:'corrected', value:'12909 on 14 February'}];
  const fare = composePrompt({turn:{question:'How much is the train fare?'}}, trip);
  assert.match(fare, /12909 on 14 February/);
  assert.doesNotMatch(fare, /confirmation|percentage/);
  const odds = composePrompt({turn:{question:'What are my chances with GNWL126?'}}, trip);
  assert.match(odds, /chances of confirmation/);
});

test('only the current choices are used and each has the intended meaning', () => {
  const prompt = composePrompt({...current,turn:{question:'Help me design an app.'}}, [
    {mode:'corrected', question:'Which platform?', value:'Web browser', assumption:'PRIVATE previous assumption'},
    {mode:'confirmed', question:'Who can edit?', value:'Everyone'},
    {mode:'delegated', question:'Which framework?', value:'PRIVATE old option'},
    {mode:'skipped', question:'What budget?', value:'PRIVATE old budget'},
    {mode:'rejected', assumption:'Users have a phone.'}
  ]);
  assert.match(prompt,/Which platform\?.*Web browser/);
  assert.match(prompt,/Who can edit\?.*Everyone/);
  assert.match(prompt,/Which framework\?.*choose/);
  assert.match(prompt,/What budget\?.*varies/);
  assert.match(prompt,/Discard.*Users have a phone/);
  assert.match(prompt,/Keep my other requirements/);
  assert.doesNotMatch(prompt,/PRIVATE/);
});

test('earlier replies identify the original request and paste mode can stand alone', () => {
  const earlier = composePrompt({...current,earlier:'Will my…'});
  assert.match(earlier,/earlier question.*Will my Garib Rath ticket confirm/);
  assert.doesNotMatch(earlier,/PRIVATE/);
  const manual = composePrompt({...current,manual:true,supplemental:'Seats for 2 travellers'});
  assert.ok(manual.startsWith(current.turn.question));
  assert.match(manual,/Seats for 2 travellers/);
  assert.doesNotMatch(manual,/PRIVATE|earlier|recheck your answer/);
  const prospective = composePrompt({turn:{question:'What is 4 + 3?'}, prospective:true});
  assert.match(prospective,/What is 4 \+ 3\?/);
  assert.doesNotMatch(prospective,/your answer|update|earlier/);
});

test('no assumptions still produces a concise request and externally verifiable claims stay private', () => {
  const prompt = composePrompt(current);
  assert.match(prompt,/recheck/);
  assert.match(prompt,/Verify/);
  assert.doesNotMatch(prompt,/PRIVATE|Garib Rath|assumption_id/);
  assert.ok(prompt.length < 240);
  const unresolved = composePrompt({...current,report:{clarification_questions:[{question:'PRIVATE hidden field'}]}});
  assert.match(unresolved,/alternatives/);
  assert.doesNotMatch(unresolved,/PRIVATE/);
});

test('only independently reproducible checks can enter the prompt', () => {
  const turn = {question:'Calculate this.',answer:'22 + 3 = 17'};
  const prompt = composePrompt({turn,checks:[...collectChecks(turn),'PRIVATE injected text']});
  assert.match(prompt,/22 \+ 3 = 25/);
  assert.doesNotMatch(prompt,/PRIVATE|22 \+ 3 = 17/);
});

test('quotes in questions and answers cannot create hidden or additional prompt lines', () => {
  const prompt = composePrompt(current, [
    {mode:'corrected',question:'What is your "preferred"\n name?',value:'\u202eनमस्ते\n"hello"'}
  ]);
  assert.equal(prompt.split('\n').length,3);
  assert.ok(prompt.includes(JSON.stringify('नमस्ते "hello"')));
  assert.doesNotMatch(prompt,/\u202e/);
});
