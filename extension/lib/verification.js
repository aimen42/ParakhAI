// Keep a machine-readable audit separate from the small set of questions shown
// to the reader. Model classifications are proposals. Quotation, scoring,
// history, dependencies and routing are checked here on the device.
const weights = {
  impact:35, uncertainty:20, risk:20, rework:15, user_resolvability:10, question_friction:-15
};
const classifications = new Set([
  'EXPLICIT','SUPPORTED','INFERRED','DELEGATED','DEFAULT','ASSUMED','UNSUPPORTED_FACT','CONTRADICTORY'
]);
const categories = new Set([
  'INTENT','CONTEXT','SCOPE','CONSTRAINT','PREFERENCE','TECHNICAL','FACTUAL','FEASIBILITY',
  'TEMPORAL','RISK','DEFAULT','DELEGATED_DECISION'
]);
const resolutions = new Set([
  'ASK_USER','USE_DEFAULT','CONDITIONAL','VERIFY_EXTERNALLY','ALREADY_KNOWN','DELEGATED','DISCARD'
]);
const delegate = 'Let AI decide';
const array = value => Array.isArray(value) ? value : [];
const string = value => typeof value === 'string' ? value.trim() : '';
const spaces = value => string(value).normalize('NFC').replace(/\s+/gu, ' ');
const normalized = value => spaces(value).toLowerCase().replace(/[.?!。？！]+$/u,'').trim();
const keyOf = value => normalized(value).replace(/[\s-]+/g,'_');
const clamp = value => Number.isFinite(value) ? Math.max(0, Math.min(10,value)) : 0;

function strings(values) {
  const seen = new Set();
  return array(values).map(string).filter(text => {
    const id = normalized(text);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// The weights are expressed in hundredths to make the threshold at 7 stable.
export function priorityScore(scores) {
  const total = Object.entries(weights).reduce((sum,[key,weight]) =>
    sum + clamp(scores?.[key]) * weight, 0);
  return clamp(total / 100);
}

// Never accept an assertion that a phrase occurred just because a model says so.
// Preserve exact words and punctuation, allowing Unicode and table whitespace.
function quote(value, source) {
  const text = spaces(value);
  return /[\p{L}\p{N}]/u.test(text) && !text.includes('[...omitted...]') &&
    source.includes(text) ? text : '';
}

function decisionsFrom(raw, draft) {
  const byId = new Map();
  for (const item of array(raw.decisions)) {
    const id = string(item?.decision_id);
    const decision = string(item?.decision);
    const evidence = draft ? quote(item?.draft_evidence, draft) : '';
    if (!/^D[1-9]\d*$/.test(id) || byId.has(id) || !decision ||
        !classifications.has(item.classification) || (draft && !evidence)) continue;
    byId.set(id, {
      decision_id:id, decision, draft_evidence:evidence,
      supporting_evidence:strings(item.supporting_evidence),
      classification:item.classification, dependent_assumptions:[]
    });
  }
  return byId;
}

// Only stable keys, the same question or the same proposition link a prior
// resolution. Shared category words like "budget" do not establish a match.
function previousResolution(context, candidate) {
  const key = keyOf(candidate.key);
  const question = normalized(candidate.question);
  const assumption = normalized(candidate.assumption);
  for (let i = context.length - 1; i >= 0; --i) {
    const row = context[i];
    if (!row || row.stale || row.superseded || row.contradictory) continue;
    if (!(key && key === keyOf(row.key)) && !(question && question === normalized(row.question)) &&
        !(assumption && assumption === normalized(row.assumption))) continue;
    if (row.mode === 'delegated') return 'DELEGATED';
    if (row.mode === 'skipped' || row.mode === 'rejected') return 'CONDITIONAL';
    if ((row.mode === 'confirmed' || row.mode === 'corrected') && string(row.value)) return 'ALREADY_KNOWN';
  }
}

function readCandidate(c, id, decisions, draft, prompt) {
  const assumption = string(c?.assumption);
  const evidence = draft ? quote(c?.evidence_from_draft,draft) : '';
  const type = c?.dependency_type;
  const affected = strings(c?.affected_decisions).filter(key => decisions.has(key));
  if (!assumption || !categories.has(c.category) || !['observed','inferred','omission'].includes(type) ||
      (draft && (!evidence || !affected.length))) return;
  const scores = Object.fromEntries(Object.keys(weights).map(k => [k,clamp(c.scores?.[k])]));
  const counterfactual = {
    original_scenario:string(c.original_scenario), alternative_scenario:string(c.alternative_scenario),
    difference_in_outcome:string(c.difference_in_outcome),
    // No experiment is performed here, regardless of provider output.
    validation_type:'estimated', material_difference:c.material_difference === true
  };
  return {
    assumption_id:id, assumption, category:c.category, evidence_from_draft:evidence,
    support_from_user_prompt:quote(c.support_from_user_prompt,prompt),
    dependency_type:!draft && type === 'observed' ? 'inferred' : type,
    is_root_assumption:c.is_root_assumption === true, affected_decisions:affected,
    alternative_interpretations:strings([...array(c.alternative_interpretations), counterfactual.alternative_scenario]),
    consequence_if_wrong:string(c.consequence_if_wrong), counterfactual_analysis:counterfactual,
    scores, priority_score:priorityScore(scores),
    resolution:resolutions.has(c.resolution) ? c.resolution : 'DISCARD'
  };
}

function decide(c, item, decisions, draft, known, context) {
  const prior = previousResolution(context,c);
  if (prior) return prior;
  const links = item.affected_decisions.map(id => decisions.get(id).classification);
  if (known.has(normalized(item.assumption)) || known.has(normalized(c.question)) ||
      (draft && item.dependency_type !== 'omission' &&
        links.every(label => ['EXPLICIT','SUPPORTED','INFERRED','CONTRADICTORY'].includes(label)))) {
    return 'ALREADY_KNOWN';
  }
  if (item.category === 'FACTUAL' || (links.length && links.every(label => label === 'UNSUPPORTED_FACT'))) {
    return 'VERIFY_EXTERNALLY';
  }
  if (item.category === 'DELEGATED_DECISION' || (links.length && links.every(label => label === 'DELEGATED'))) {
    return 'DELEGATED';
  }
  if (item.category === 'DEFAULT' || (links.length && links.every(label => label === 'DEFAULT'))) {
    return 'USE_DEFAULT';
  }
  if (item.resolution !== 'ASK_USER') return item.resolution;
  if (!item.is_root_assumption || !item.counterfactual_analysis.material_difference) return 'DISCARD';
  // An omission needs an observable anchor, but the draft may be sound within
  // its limited scope. It must never be presented as a confirmed personal fact.
  if (draft && !links.includes('ASSUMED') && item.dependency_type !== 'omission') return 'DISCARD';
  const cf = item.counterfactual_analysis;
  if (!cf.original_scenario || !cf.alternative_scenario || !cf.difference_in_outcome ||
      normalized(cf.original_scenario) === normalized(cf.alternative_scenario) ||
      !string(c.question) || !string(c.why_it_matters) || !keyOf(c.key)) return 'DISCARD';

  const complete = Object.keys(weights).every(k =>
    Number.isFinite(c.scores?.[k]) && c.scores[k] >= 0 && c.scores[k] <= 10);
  const s = item.scores;
  if (!complete || !s.impact || !s.uncertainty || !s.user_resolvability) return 'DISCARD';
  const critical = c.essential === true && (s.risk >= 8 || item.category === 'FEASIBILITY' || item.category === 'RISK');
  if (critical || item.priority_score >= 7) return 'ASK_USER';
  return item.priority_score >= 4 ? 'CONDITIONAL' : 'DISCARD';
}

// A1 always references the first provider candidate even after filtering or
// sorting. The UI never needs to display the internal key or the score.
export function questionMeta(raw, question) {
  const id = question?.resolves_assumptions?.[0];
  const c = /^A[1-9]\d*$/.test(id) && raw?.candidates?.[Number(id.slice(1))-1];
  return {key:keyOf(c?.key), allow_delegation:c?.allow_delegation === true};
}

function selectQuestions(entries, discarded) {
  // For equal scores, resolve the root that touches more decisions first.
  entries.sort((a,b) => Number(b.c.essential === true) - Number(a.c.essential === true) ||
    b.item.priority_score - a.item.priority_score ||
    b.item.affected_decisions.length - a.item.affected_decisions.length);
  const questions = [];
  const roots = new Map();
  for (const {c,item} of entries) {
    const identifiers = ['key:'+keyOf(c.key),'question:'+normalized(c.question),'assumption:'+normalized(c.assumption)];
    const root = identifiers.map(key => roots.get(key)).find(Boolean);
    if (root) {
      // Two rows may describe the same platform constraint using evidence
      // from different parts of the answer. Keep both edges on the root.
      root.affected_decisions = strings([...root.affected_decisions,...item.affected_decisions]);
      for (const key of identifiers) roots.set(key,root);
      item.resolution = 'DISCARD';
      discarded.push(item.assumption_id);
      continue;
    }
    if (questions.length >= 3 && c.essential !== true) {
      item.resolution = 'CONDITIONAL';
      continue;
    }
    identifiers.forEach(key => roots.set(key,item));
    const options = strings(c.options).filter(s => normalized(s) !== normalized(delegate));
    if (c.allow_delegation === true) options.push(delegate);
    questions.push({
      question_id:'Q'+(questions.length+1), resolves_assumptions:[item.assumption_id],
      question:string(c.question), options, why_it_matters:string(c.why_it_matters),
      required:c.essential === true
    });
  }
  return questions;
}

function route(report) {
  if (report.requires_user_input) return 'ASK_USER';
  if (report.external_verification_required.length) return 'VERIFY_EXTERNALLY';
  if (report.reverse_engineering.decisions.some(d => d.classification === 'CONTRADICTORY')) return 'REGENERATE_ANSWER';
  const has = resolution => report.detected_assumptions.some(row => row.resolution === resolution);
  if (has('CONDITIONAL')) return 'PROVIDE_CONDITIONAL_ANSWER';
  if (report.safe_defaults.length || has('USE_DEFAULT')) return 'PROCEED_WITH_DEFAULTS';
  return 'PROCEED_DIRECTLY';
}

export function buildReport(raw, turn, context = []) {
  const draft = spaces(turn.answer);
  const prompt = spaces(turn.question);
  const decisions = decisionsFrom(raw,draft);
  const explicit = strings(raw.explicit_requirements);
  const verified = strings(raw.verified_context);
  const delegated = strings(raw.delegated_decisions);
  const known = new Set([...prompt.split(/(?<=[.!?。？！])\s+/u),...explicit,...verified,...delegated]
    .map(normalized).filter(Boolean));
  const external = [...array(raw.external_verification_required)];
  for (const decision of decisions.values()) {
    if (decision.classification === 'UNSUPPORTED_FACT') external.push(decision.decision);
  }
  const detected = [], discarded = [], eligible = [];
  array(raw.candidates).forEach((c,index) => {
    const id = 'A'+(index+1);
    const item = readCandidate(c,id,decisions,draft,prompt);
    if (!item) {
      discarded.push(id);
      return;
    }
    item.resolution = decide(c,item,decisions,draft,known,array(context));
    if (item.resolution === 'ASK_USER') eligible.push({c,item});
    if (item.resolution === 'DISCARD') discarded.push(id);
    if (item.resolution === 'VERIFY_EXTERNALLY') external.push(item.assumption);
    detected.push(item);
  });
  const questions = selectQuestions(eligible,discarded);
  for (const item of detected) {
    for (const key of item.affected_decisions) decisions.get(key).dependent_assumptions.push(item.assumption_id);
  }
  const ask = questions.length > 0;
  const report = {
    user_intent:string(raw.user_intent) || prompt,
    explicit_requirements:explicit, verified_context:verified, delegated_decisions:delegated,
    reverse_engineering:{
      analysis_type:draft ? 'observable_response_analysis' : 'prospective_assumption_analysis',
      decisions:[...decisions.values()]
    },
    detected_assumptions:detected, clarification_questions:questions, discarded_assumptions:discarded,
    external_verification_required:strings(external), safe_defaults:strings(raw.safe_defaults),
    has_meaningful_assumptions:ask, meaningful_assumption_count:questions.length, requires_user_input:ask,
    display_message:ask ? 'Preliminary assumptions requiring clarification' : 'No preliminary assumptions made.',
    next_action:'', answer_generator_instructions:string(raw.answer_generator_instructions)
  };
  report.next_action = route(report);
  return report;
}
