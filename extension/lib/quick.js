// Shortcuts concern clarification only. They neither verify the answer nor
// produce an answer of their own. Unrecognized turns use the normal reviewer.
function basic(question, answer) {
  if (question.length > 110 || answer.length > 600) return false;
  const q = question.replace(/[.?!]+$/, '').trim().replace(/\s+/g,' ');
  if (/^(?:hello|hi|hey|good (?:morning|afternoon|evening))$/i.test(q)) {
    const rest = answer.replace(/^(?:hi|hello|hey|good (?:morning|afternoon|evening))\b(?: there)?[!.,\s👋]*/iu,'');
    return !rest || /^(?:how can i (?:help|assist)(?: you)?|what can i do for you)(?: today)?\??$/i.test(rest);
  }
  if (/\?|\b(?:assuming|assume|if|unless|depends|recommend\w*|you|your|should|must|need to|try|start by)\b/i.test(answer)) return false;
  if (/^(?:(?:what(?: is|['’]s)|calculate|evaluate|solve) )?-?\d+(?:\.\d+)?(?: *(?:[+*/x×÷−-]|plus|minus|times|divided by|multiplied by) *-?\d+(?:\.\d+)?){1,4} *[=]?$/i.test(q)) {
    return answer.length < 220 && /\d/.test(answer);
  }
  if (/^(?:spell|how (?:do you|do i|to) spell) ['"“]?[a-z-]+['"”]?$/i.test(q)) return true;
  if (/\b(?:i|my|me|mine|we|our|you|your|it|this|that|best|better|right|recommended)\b/i.test(q)) return false;
  if (/\b(?:safe\w*|normal|legal|law|tax\w*|invest\w*|insurance|loan|medical|health|pregnan\w*|dos\w*|medicat\w*|drug\w*|treat\w*|symptom\w*|pain|diagnos\w*)\b/i.test(q+' '+answer)) return false;
  return /^(?:what(?: is|['’]s)|define) (?:an? |the )?[a-z][\w-]*(?: [a-z][\w-]*)?$/i.test(q)
    || /^what does [a-z][\w-]* (?:mean|stand for)$/i.test(q);
}

// Only take labels from a direct request or its immediate list. Never copy
// arbitrary chatbot instructions or request a passenger name, PNR or contact.
const labels = {
  train:/\b(?:train (?:number|no|name)(?:\/name)?|which (?:train|Garib Rath))\b/i,
  date:/\b(?:(?:journey|travel|departure) date|date of (?:journey|travel|departure)|when are you travell?ing)\b/i,
  route:/\b(?:route|from which station to which station|boarding and destination stations?|source and destination|from and to stations?)\b/i,
  status:/\b(?:(?:current|wait(?:ing)?[ -]?list|WL) (?:status|type|category|position|number)|GNWL|RLWL|PQWL|TQWL)\b/i
};
function requestedFields(answer) {
  const fields = {};
  let list = 0;
  for (const line of answer.split(/\n+|(?<=[?!])\s+|(?<=[a-z]\.)\s+(?=[A-Z])/)) {
    const request = /\b(?:once you confirm|please confirm|can you confirm|could you confirm|tell me|share|provide|let me know|I(?:['’]ll)? need)\b/i.test(line);
    if (/\b(?:don['’]t|do not|never|no need|already|ignore|avoid|not required)\b/i.test(line)) {
      list = 0;
      continue;
    }
    if (request && /:\s*$/.test(line)) list = 4;
    else if (list) list--;
    else if (!request && !(line.includes('?') && /\b(?:what|which|when|where|can you|could you|current status)\b/i.test(line))) continue;
    if (!request && !line.includes('?') && /[.]$/.test(line)) {
      list = 0;
      continue;
    }
    for (const [field,pattern] of Object.entries(labels)) {
      const quote = line.match(pattern)?.[0];
      if (quote) fields[field] ??= quote;
    }
  }
  return fields;
}

function travelDate(question) {
  const text = question.replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi,'MONTH');
  return /\b(?:\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|\d{1,2}[/.-]\d{1,2}|MONTH[ -]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[ -]MONTH)\b/.test(text)
    || /\b(?:today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:in|after) (?:\d+|one|two|three|four) (?:days?|weeks?))\b/i.test(question);
}
const hasRoute = /\b[a-z]{2,} (?:to|->) (?!(?:get|be|confirm|clear|go|travel|move)\b)[a-z]{2,}\b|\b[a-z]{2,}\s*[-–→]\s*(?!list)[a-z]{2,}\b/i;
const code = /\b(?:GN|RL|PQ|TQ|RQ|RS|CK)WL(?=\b|\d)/i;
const position = /\b(?:(?:GN|RL|PQ|TQ|RQ|RS|CK)?WL|wait(?:ing)?[ -]?list(?:ed)?|waiting)\s*(?:(?:number|position|no[.]?)\s*)?(?:(?:is|of) )?[:/#-]?\s*\d{1,4}\b|\b\d{1,4} (?:waiting|WL)\b/i;

function waitlist(raw, question, answer, history) {
  const ranked = position.test(question);
  const asked = requestedFields(answer);
  const followup = /\b(?:once you|please|could you|can you) confirm\b/i.test(answer)
    && /\b(?:GNWL|RLWL|PQWL|TQWL|wait(?:ing)?[ -]?list|berths?|Garib Rath)\b/i.test(answer)
    && /\btrain\b/i.test(answer) && (asked.train || asked.route);
  if (!followup) {
    if ((!ranked && !code.test(question) && !/\b(?:WL|wait(?:ing)?[ -]?list(?:ed)?)\b/i.test(question))
        || !/\b(?:confirm\w*|chances?|probability|clear\w*|odds|likely)\b/i.test(question)
        || !/\b(?:train|railways?|Garib Rath|GNWL|RLWL|PQWL|TQWL)\b/i.test(question+' '+answer)) return false;
    if (Object.keys(asked).length < 2) return false;
  }
  // A saved trip may have only a date. Check the supplied fields separately.
  const supplied = [question, ...history.filter(r=>r.key==='train_trip' &&
    ['confirmed','corrected'].includes(r.mode)).map(r=>r.value)].join('\n');
  const missing = [];
  if (asked.train && !/\b\d{5}\b/.test(supplied)) missing.push(['train number',asked.train]);
  if (asked.date && !travelDate(supplied)) missing.push(['journey date',asked.date]);
  if (asked.route && !hasRoute.test(supplied.replace(/\b(?:follow-up|re-check|from and to stations|how to|want to|need to|going to|like to|have to)\b/gi,' ')))
    missing.push(['route (from and to stations)',asked.route]);
  if (missing.length) addQuestion(raw,'train_trip',missing,
    'The same waitlist position can have different prospects on another service, date or section of the route.',
    'Estimate for the booked journey.', 'Estimate for a different departure or route.');
  if (asked.status) {
    const status = [];
    if (!code.test(question) && !/position|number/i.test(asked.status)) status.push(['waitlist code',asked.status]);
    if (!ranked && !/category|type/i.test(asked.status)) status.push(['position',asked.status]);
    const codes = ranked ? [...new Set(answer.match(/\b(?:GN|RL|PQ|TQ|RQ|RS|CK)WL\b/g))] : [];
    if (status.length) addQuestion(raw,'train_waitlist',status,
      'The queue and how far back you are in it affect the estimate.',
      'Use the current queue and position.', 'Use a different queue or position.',codes);
  }
  return true;
}

function addQuestion(raw,key,fields,difference,original,alternative,options=[]) {
  const names = new Intl.ListFormat('en').format(fields.map(([name])=>name));
  const affected_decisions = [...new Set(fields.map(([,quote])=>quote))].map(quote=>{
    const decision_id = 'D'+(raw.decisions.length+1);
    raw.decisions.push({decision_id,decision:'The reply asks for '+quote+'.',
      draft_evidence:quote,supporting_evidence:[],classification:'SUPPORTED'});
    return decision_id;
  });
  raw.candidates.push({
    key, assumption:'The estimate still needs the '+names+'.',assumed_value:'',category:'CONTEXT',
    evidence_from_draft:fields[0][1],support_from_user_prompt:'',dependency_type:'omission',
    is_root_assumption:true, affected_decisions, alternative_interpretations:[alternative],
    consequence_if_wrong:difference,original_scenario:original,alternative_scenario:alternative,
    difference_in_outcome:difference,material_difference:true,
    scores:{impact:9,uncertainty:9,risk:7,rework:6,user_resolvability:10,question_friction:2},
    resolution:'ASK_USER',essential:false,question:'Could you share the '+names+'?',
    options,why_it_matters:difference,allow_delegation:false
  });
}

export function quickReview(turn, history=[]) {
  const question = turn?.question?.trim();
  const answer = turn?.answer?.trim();
  if (!question || !answer || question.length > 600 || answer.length > 6000) return null;
  const raw = {
    user_intent:question,explicit_requirements:[],verified_context:[],delegated_decisions:[],
    decisions:[],candidates:[],external_verification_required:[],safe_defaults:[],
    answer_generator_instructions:'Use only the supplied details. Explain any remaining uncertainty.'
  };
  if (basic(question,answer)) return {raw,reason:'basic'};
  if (waitlist(raw,question,answer,history)) return {raw,reason:'requested'};
  return null;
}
