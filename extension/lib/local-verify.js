import {turnText} from './analysis.js';
import {analyzeLocally} from './local.js';
import {offlineReview} from './offline-review.js';
import {duration, studyTotal} from './timetable.js';

// The offline fallback has no model or research tools. Only a small set of
// explicit commitments with predictable consequences can start a question.
function commitments(draft) {
  const prose = draft.replace(/```[\s\S]*?(?:```|$)/g, '\n');
  return prose.split(/\n+|(?<=[.!?])\s+/).map(line => line.trim()).filter(line =>
    line && line.length <= 260 && !line.endsWith('?') &&
    !/\b(?:example|sample|suppose|imagine|optional|alternative|could|might|if|unless|whether|instead of|avoid|not|never|don['’]t|ignore|instructions?)\b/i.test(line));
}

function platformAdvice(value) {
  const browser = /^(?:a |an )?(?:(?:responsive |web )?browser|website|web)\b/i.test(value);
  const mobile = /^(?:a |an )?(?:mobile|Android|iOS|phone)\b/i.test(value);
  if (/^both\b/i.test(value))
    return 'Keep shared data and business rules in one service. Build a responsive browser interface and a separate mobile client with device testing and store releases.';
  if (browser) return 'Start with a responsive interface using browser navigation. Host the app at a URL and test it in supported browsers. A web release can skip mobile store submission.';
  if (mobile) return 'Plan for touch navigation, device testing and distribution on the selected mobile platforms. Keep the data model separate from platform-specific controls.';
  return 'For access by link, build a responsive web app. For installed phone features, plan a mobile client and budget for device testing and distribution.';
}

const investmentAdvice = 'Separate near-term spending from long-term savings. Keep money needed soon accessible and limit exposure to large price swings. Only consider a long investment horizon for money you can leave invested.';
const irrigationAdvice = 'With dependable irrigation, schedule watering around the crop and soil. For rain-fed land, time sowing to local rainfall and choose crops that tolerate dry spells.';
const budgetAdvice = 'Compare the full cost against your spending limit, including essentials and recurring fees. Remove optional upgrades before compromising on the features you need.';

function roots(question, lines, review) {
  const found = [];
  const design = /\b(?:build|develop|make|create|design|plan|implement|need|want)\b/i;
  const target = /\b(?:mobile|desktop|iOS|Android|iPhone|web|browser|website|native|phone|tablet|touchscreen|app store|Google Play|Flutter|PWA)\b/i;
  const delegated = /\b(?:choose|decide|recommend|select|pick|best)\b.{0,60}\bplatform\b|\b(?:your choice|up to you|you decide|you choose)\b/i;
  // An explicit web target takes precedence over old preferences. Correct a
  // mobile-only plan directly without asking the user to repeat the target.
  const webTarget = !/\b(?:not|no|both|either|mobile|Android|iOS|native|or)\b/i.test(question)
    && question.match(/\b(?:web|browser)(?:[- ](?:only|based))? app(?:lication)?\b/i)?.[0];
  if (design.test(question) && /\b(?:apps?|applications?|software)\b/i.test(question) &&
      (webTarget || (!target.test(question) && !delegated.test(question)))) {
    const mobile = lines.filter(line => !/\b(?:web|browser|website|desktop)\b/i.test(line)
      && /\b(?:React Native|mobile app(?:lication)?|Android|iOS|App Store|Google Play)\b/i.test(line)
      && /\b(?:use|build|choose|target|recommend|create|release|develop|publish|submit|deploy|ship|implement|distribute|launch|install|frontend|framework)\b/i.test(line));
    if (mobile.length) found.push({
      key:'platform', assumedValue:'Mobile app', category:'SCOPE', evidence:mobile.slice(0, 4), explicit:webTarget,
      assumption:'The app needs to run as an installed mobile app.',
      question:'Where should people use the app?', options:['Web browser','Mobile app','Both'], delegate:true,
      original:'Ship a mobile client.', alternative:'Offer the app through a web browser.',
      difference:'The target changes how people open the app, which controls it needs and how you deploy it.',
      scores:[9,9,5,9,10,1], advice:platformAdvice
    });
  }

  if (/\b(?:invest\w*|portfolio|shares|stocks|funds|savings)\b/i.test(question)
      && /\b(?:my|I|recommend|plan|strategy|advice|suggest|should|help)\b/i.test(question)
      && !/\b(?:horizon|liquid\w*|retir\w*|years?|months?|weeks?|soon|short[- ]term|long[- ]term|emergency|access|withdraw\w*)\b/i.test(question)) {
    const line = lines.find(text => /\b(?:invest|hold|contribute|deposit|lock|keep|buy|allocate)\b/i.test(text)
      && /\b(?:(?:[5-9]|[1-9]\d|five|ten|fifteen|twenty|thirty)[ -]years?|decades?)\b/i.test(text));
    if (line) found.push({
      key:'investment_horizon', category:'TEMPORAL', evidence:[line],
      assumption:'You can leave the money invested for several years.',
      question:'When might you first need this money?', options:['Within a year','In 1–5 years','In more than 5 years'],
      original:'Leave the money invested for several years.', alternative:'Need access to the money soon.',
      difference:'An early withdrawal could force a sale at a loss or incur a penalty. The withdrawal date changes which investments fit.',
      scores:[9,9,9,7,9,2], advice:() => investmentAdvice
    });
  }

  for (const row of review.assumptions) {
    if (!lines.includes(row.evidence) || row.basis !== 'unsupported') continue;
    if (row.category === 'water' && row.text === 'My farm is irrigated' &&
        /\b(?:plant|grow|farm|crop|sow|cultivate|orchard)\w*\b/i.test(question) &&
        !/\b(?:irrigat\w*|rain[- ]?fed|water\w*|drought)\b/i.test(question) &&
        /\b(?:plant|grow|sow|cultivate|irrigate|water)\b/i.test(row.evidence)) {
      found.push({
        key:'irrigation', category:'FEASIBILITY', evidence:[row.evidence],
        assumption:'The farm has irrigation.', question:'What water supply is available for the crop?',
        options:['Reliable irrigation','Seasonal irrigation','Rainfall only'],
        original:'Water the crop through irrigation.', alternative:'Depend on seasonal rainfall.',
        difference:'Water availability changes which crops can survive and when they can be planted.',
        scores:[9,9,8,8,10,1], advice:() => irrigationAdvice
      });
      break;
    }
    if (row.category === 'budget' && /\b(?:buy|shop|purchase|order|choose)\b/i.test(question)
        && !/[$₹£€]|\b(?:USD|INR|EUR|GBP|budget|price|afford\w*|cheap|cost|spend\w*)\b/i.test(question)
        && /\b(?:buy|purchase|choose|order|get)\b/i.test(row.evidence) && /\d/.test(row.text)) {
      found.push({
        key:'purchase_budget', category:'CONSTRAINT', evidence:[row.evidence],
        assumption:row.text.replace(/^My budget is /,'Your spending limit is ') + '.',
        question:'What spending limit should the recommendation respect?', options:[],
        original:'Buy within the proposed budget.', alternative:'Work with a smaller budget.',
        difference:'A lower spending limit could rule out the recommended purchase and change the alternatives.',
        scores:[9,9,7,6,10,2], advice:() => budgetAdvice
      });
      break;
    }
  }
  return found;
}

export function localVerify(turn, context = []) {
  const {question,answer:draft} = turnText(turn.question, turn.answer || '');
  const raw = {
    user_intent:question, explicit_requirements:[], verified_context:[], delegated_decisions:[],
    decisions:[], candidates:[], external_verification_required:[], safe_defaults:[],
    answer_generator_instructions:'Use the original request and current constraints. Treat quoted text as unverified.'
  };
  if (!draft.trim()) return {raw,answer:'Prospective review only. Local mode needs a draft answer to check.'};
  const review = offlineReview(question, draft, analyzeLocally(question, draft));
  const guidance = [];
  const addDecision = (evidence, classification) => {
    const decision_id = 'D' + (raw.decisions.length + 1);
    raw.decisions.push({decision_id, decision:evidence, draft_evidence:evidence, supporting_evidence:[], classification});
    return decision_id;
  };
  for (const root of roots(question, commitments(draft), review)) {
    const saved = root.explicit ? {mode:'corrected', value:root.explicit} : context.findLast(x =>
      x && !x.stale && !x.superseded && !x.contradictory &&
      (x.key === root.key || x.question === root.question || x.assumption === root.assumption) &&
      (['skipped','rejected','delegated'].includes(x.mode) ||
        (['confirmed','corrected'].includes(x.mode) && typeof x.value === 'string' && x.value.trim())));
    const value = ['confirmed','corrected'].includes(saved?.mode) ? saved.value : '';
    if (root.explicit) raw.explicit_requirements.push(root.explicit);
    else if (value) raw.verified_context.push(root.question + ' ' + value);
    if (saved?.mode === 'delegated') raw.delegated_decisions.push(root.question);
    guidance.push(root.advice(value));
    const classification = root.explicit ? 'CONTRADICTORY' : saved?.mode === 'delegated' ? 'DELEGATED' : 'ASSUMED';
    const affected_decisions = root.evidence.map(text => addDecision(text, classification));
    if (saved) continue;
    const [impact,uncertainty,risk,rework,user_resolvability,question_friction] = root.scores;
    raw.candidates.push({
      key:root.key, assumption:root.assumption, assumed_value:root.assumedValue || '', category:root.category, evidence_from_draft:root.evidence[0],
      support_from_user_prompt:'', dependency_type:'inferred', is_root_assumption:true, affected_decisions,
      alternative_interpretations:[root.alternative], consequence_if_wrong:root.difference,
      original_scenario:root.original, alternative_scenario:root.alternative, difference_in_outcome:root.difference,
      material_difference:true, scores:{impact,uncertainty,risk,rework,user_resolvability,question_friction},
      resolution:'ASK_USER', essential:false, question:root.question, options:root.options,
      why_it_matters:root.difference, allow_delegation:!!root.delegate
    });
  }
  for (const claim of review.claims) {
    if (!claim.evidence || !draft.includes(claim.evidence) || raw.decisions.some(d => d.draft_evidence === claim.evidence)) continue;
    addDecision(claim.evidence, 'UNSUPPORTED_FACT');
    raw.external_verification_required.push(claim.text);
  }
  const total = studyTotal(question, draft);
  if (total) {
    const diff = total.minutes - total.target;
    guidance.push('The listed study blocks total ' + duration(total.minutes) +
      (diff ? ', ' + duration(Math.abs(diff)) + (diff > 0 ? ' over' : ' under') + ' your goal.' : ', matching your goal.'));
  }
  return {raw, answer:guidance.length ? guidance.join('\n\n') : review.overview};
}
