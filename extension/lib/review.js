import {turnText} from './analysis.js';
import {reviewEndpoint} from './settings.js';
import {buildReport,questionMeta} from './verification.js';
import {localVerify} from './local-verify.js';
import {collectChecks,contradictsChecks} from './checks.js';

import {quickReview} from './quick.js';
import {reviewBudget,withDeadline} from './deadline.js';
const clarifyEndpoint = new URL('/api/clarify',reviewEndpoint).href;
const endpoint = new URL('/api/verify',reviewEndpoint).href;
const same = (a,b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const text = (s,length) => typeof s === 'string' ? s.trim().slice(0,length) : '';

export function mergeChoices(previous, changes) {
  const rows = new Map();
  for (const row of [...previous,...changes]) {
    rows.delete(row.key);
    rows.set(row.key,row);
  }
  return [...rows.values()].slice(-16);
}

// Reconstruct answers from the trusted session record. The panel only supplies
// question IDs and responses, never original prompt text or an analysis graph.
export function resolveQuestions(state,responses) {
  const questions = state.report.clarification_questions;
  if (!Array.isArray(responses) || !questions.length || state.round >= 2) throw Error('This review is complete.');
  return questions.map(question => {
    const response = responses.find(r=>r?.question_id===question.question_id);
    const meta = state.meta[question.question_id];
    const value = text(response?.value,500);
    let mode = response?.mode || 'skipped';
    if (mode === 'answered') {
      mode = !value ? 'skipped' : same(value,meta.assumed_value) ? 'confirmed' : 'corrected';
    } else if (mode === 'delegated' && !meta.allow_delegation || !['delegated','rejected','skipped'].includes(mode)) {
      throw Error('Please check the selected answers.');
    }
    return {key:meta.key, question:text(question.question,500), assumption:meta.assumption,
      mode, value:mode==='corrected' || mode==='confirmed' ? value : ''};
  });
}

export function correctionFor(rows,earlier) {
  const quote = value=>JSON.stringify(value.replace(/[.]$/,''));
  const lines = [earlier ? 'Please rebuild the answer to '+quote(earlier)+'.' : 'Please rebuild your last answer.'];
  for (const r of rows) {
    const name = quote(r.question);
    if (r.mode==='delegated') lines.push('Choose a suitable solution for '+name+'.');
    else if (r.mode==='skipped') lines.push('Cover the relevant alternatives for '+name+' without assuming my answer.');
    else if (r.mode==='rejected') lines.push('Drop this premise and any choices that depend on it: '+quote(r.assumption)+'.');
    else {
      if (r.mode==='corrected') lines.push('Reconsider the premise '+quote(r.assumption)+'.');
      lines.push('For '+name+' use my answer '+quote(r.value)+'.');
    }
  }
  lines.push('Keep my other requirements and revise all affected decisions.');
  return lines.join('\n');
}

// A capability reference may explain what a framework supports, but it cannot
// establish the desired platform. Treat a costly commitment as a root when
// two independent, concrete decisions depend on it and the generator either
// repeated the draft or treated a high-rework choice as a low-uncertainty default.
function checkCommitments(raw,turn,context,answer) {
  if (!turn.answer) return raw;
  const duplicate = same(turn.answer,answer);
  // Do not interrupt when the direct answer already covers both targets.
  if (/\b(?:web(?:site)?|browser|PWA)\b/i.test(answer) && /\b(?:mobile|native|Android|iOS)\b/i.test(answer)) return raw;
  const questionable = raw.candidates.filter(c =>
    (c.resolution==='USE_DEFAULT' || c.resolution==='ASK_USER' && c.scores?.uncertainty<=5) && c.scores?.rework>=5 &&
    !c.support_from_user_prompt && c.material_difference && c.affected_decisions?.length>1);
  if (!duplicate && !questionable.length) return raw;
  const fallback = localVerify(turn,context).raw;
  const decisions = [...raw.decisions], candidates = [...raw.candidates];
  let generator = raw.answer_generator_instructions, defaults = raw.safe_defaults;
  for (const local of fallback.candidates) {
    if (local.affected_decisions.length<2) continue;
    const i = candidates.findIndex(c=>c.key===local.key ||
      (local.key==='platform' && /\b(?:app stores?|mobile)\b/i.test(c.assumption) &&
       /\b(?:browser|web)\b/i.test(c.alternative_scenario)));
    if (!duplicate && i<0) continue;
    if (i>=0 && !questionable.includes(candidates[i])) continue;
    if (i<0 && raw.candidates.length) continue;
    const ids = [];
    for (const entry of fallback.decisions.filter(d=>local.affected_decisions.includes(d.decision_id))) {
      const existing = decisions.findIndex(d=>d.draft_evidence===entry.draft_evidence);
      if (existing>=0) {
        const old = decisions[existing];
        if (['EXPLICIT','DELEGATED','CONTRADICTORY'].includes(old.classification)) continue;
        decisions[existing] = {...old,classification:'ASSUMED'};
        ids.push(old.decision_id);
      } else {
        const decision_id = 'D'+(1000+decisions.length);
        decisions.push({...entry,decision_id});
        ids.push(decision_id);
      }
    }
    if (new Set(ids).size>=2) {
      // The client and deployment path also determine native-only features.
      if (local.key==='platform') {
        for (let n=0;n<decisions.length;n++) {
          const d = decisions[n];
          if (!['EXPLICIT','DELEGATED','CONTRADICTORY'].includes(d.classification) &&
              /\bnative (?:push |device )?(?:notifications?|gestures?|navigation|permissions?)\b/i.test(d.draft_evidence)) {
            ids.push(d.decision_id);
            decisions[n] = {...d,classification:'ASSUMED'};
          }
        }
        defaults = (defaults || []).filter(s=>!/\b(?:mobile|app stores?|iOS|Android|React Native|native)\b/i.test(s));
        generator='Use the chosen target platform. Reconsider the client, navigation, notifications, deployment and testing together. If unspecified, give separate web and mobile paths.';
      }
      const resolved = {...local,affected_decisions:[...new Set(ids)]};
      if (i>=0) candidates[i]=resolved;
      else candidates.push(resolved);
    }
  }
  return {...raw,candidates,decisions,safe_defaults:defaults,answer_generator_instructions:generator};
}

function makeResult(data,turn,context,round,handoff=false) {
  const {raw,answer,sources=[]} = data;
  if ((!handoff && !text(answer,1)) || !raw || !Array.isArray(raw.candidates) || !Array.isArray(raw.decisions)) throw Error('Invalid analysis.');
  // Cap follow-ups at one round of NEW essential issues. Resolution of an
  // earlier question always takes priority over a newly proposed question.
  const candidates = raw.candidates.map(c=>{
    const key = text(c.key,96).toLowerCase().replace(/[^a-z0-9_]+/g,'_');
    const suppressed = round===2 || (round===1 && !c.essential);
    return {...c,key,options:Array.isArray(c.options) ? c.options.filter(s=>typeof s==='string' && s.length<=500) : [],
      resolution:suppressed && c.resolution==='ASK_USER' ? 'CONDITIONAL' : c.resolution};
  });
  const input = {...raw,candidates};
  const report = buildReport(input,turn,context);
  const meta = {};
  for (const q of report.clarification_questions) {
    const id = q.resolves_assumptions[0];
    const row = candidates[Number(id.slice(1))-1];
    meta[q.question_id] = {...questionMeta(input,q),assumed_value:text(row.assumed_value,500),assumption:text(row.assumption,600)};
  }
  if (handoff) return {report,meta};
  const links = sources.filter(s=>s && typeof s.title==='string' && typeof s.url==='string' &&
    /^https:\/\/(www\.niddk\.nih\.gov|www\.investor\.gov|reactnative\.dev)\//i.test(s.url));
  const sourcesUsed = links.filter(link=>!link.url.includes('reactnative.dev') || /react native/i.test(answer));
  return {report,meta,overview:report.requires_user_input ? '' : answer,sources:sourcesUsed};
}

export async function verifyTurn(state,context,changes,localOnly,signal) {
  const turn = state.turn || turnText(state.question,state.answer);
  const checks = collectChecks(turn);
  const {round, supplemental, handoff} = state;
  const known = mergeChoices(context,changes);
  const finish = data => {
    const result = makeResult(data,turn,known,round,handoff);
    return handoff ? {...result,checks} : result;
  };
  signal.throwIfAborted();
  if (handoff && !supplemental) {
    const immediate = quickReview(turn);
    if (immediate) return {...finish(immediate),quick:immediate.reason};
  }
  function limited(reason) {
    const local = localVerify(turn,known);
    // Do not ask even an offline question if it may already be resolved by
    // supplied context that this English-only matcher cannot interpret.
    if (supplemental) {
      const withNotes = localVerify({...turn,question:turn.question+'\n'+supplemental},known);
      local.raw.candidates = local.raw.candidates.filter(c=>withNotes.raw.candidates.some(other=>other.key===c.key));
      local.answer = withNotes.answer;
    }
    if (contradictsChecks(turn.answer) && checks.length) local.answer = checks.join('\n');
    const result = finish(local);
    return {...result,local:true,reason};
  }
  if (localOnly) return limited('preference');
  try {
    const budget = handoff ? reviewBudget(turn,supplemental) : 28500;
    return await withDeadline(signal,budget,async requestSignal => {
      const response = await fetch(handoff ? clarifyEndpoint : endpoint,{
        method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json'},signal:requestSignal,
        body:JSON.stringify({...turn,context,changes,checks,round,supplemental})
      });
      if (!response.ok) return limited(response.status===429?'limit':response.status===504?'timeout':'service');
      try {
        const data = await response.json();
        requestSignal.throwIfAborted();
        if (!round && !supplemental && data.raw) {
          data.raw=checkCommitments(data.raw,turn,known,handoff ? turn.answer : data.answer);
        }
        if (!handoff && contradictsChecks(data.answer)) return limited('audit');
        return finish(data);
      } catch (error) {
        if (requestSignal.aborted) throw error;
        return limited('evidence');
      }
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return limited(error.name==='TimeoutError' ? 'timeout' : 'service');
  }
}
