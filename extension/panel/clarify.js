import {resolveQuestions} from '../lib/review.js';
import {chatMessage} from '../lib/chat-prompt.js';
// Model text stays inert, including text that happens to contain markup.
function node(tag, name = '', text = '') {
  const el = document.createElement(tag);
  if (name.startsWith('#')) el.id = name.slice(1);
  else if (name) el.className = name;
  if (text) {
    el.dir = 'auto';
    el.textContent = text;
  }
  return el;
}

const delegate = 'Let AI decide';
const isDelegate = text => /^let ai decide[.!]?$/i.test(text.trim());

function ask(form, question, assumptions, prospective, index, requested) {
  const field = node('fieldset', 'clarifyQuestion');
  field.dataset.id = question.question_id;
  for (const id of question.resolves_assumptions) {
    const premise = assumptions.find(item => item.assumption_id === id);
    if (!premise) continue;
    if (requested) continue;
    const label = premise.dependency_type === 'omission' ? 'Missing detail'
      : prospective ? 'Possible assumption' : 'Assumption';
    const block = node('div', 'clarifyPremise');
    block.append(node('strong', '', label), node('p', 'clarifyAssumption', premise.assumption));
    if (!prospective && premise.evidence_from_draft) {
      const source = node('details', 'evidence');
      source.append(node('summary', '', 'Show quote'), node('blockquote', '', premise.evidence_from_draft));
      block.append(source);
    }
    field.append(block);
  }
  const prompt = node('h2', 'clarifyPrompt', question.question);
  prompt.id = 'clarifyPrompt' + index;
  field.setAttribute('aria-labelledby', prompt.id);
  const why = node('p', 'clarifyWhy');
  why.id = 'clarifyWhy' + index;
  why.append(node('strong', '', 'Why it matters'), node('span', '', question.why_it_matters));
  const choices = node('div', 'clarifyChoices');
  const custom = node('textarea', 'clarifyCustom');
  custom.dir = 'auto';
  custom.rows = 1;
  custom.maxLength = 500;
  custom.setAttribute('aria-labelledby', prompt.id);
  custom.setAttribute('aria-describedby', why.id);
  const actions = node('div', 'clarifyActions');
  const options = question.options || [];
  const canDelegate = question.allow_delegation ?? options.some(isDelegate);
  let chosen;
  function choose(next) {
    chosen?.button.setAttribute('aria-pressed', 'false');
    chosen = next;
    chosen?.button.setAttribute('aria-pressed', 'true');
  }
  function addOption(parent, label, mode, style) {
    const button = node('button', style, label);
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    const option = {button, mode, value:mode === 'answered' ? label : ''};
    button.onclick = () => {
      custom.value = '';
      choose(chosen === option ? null : option);
    };
    parent.append(button);
  }
  for (const option of options) {
    if (!isDelegate(option)) addOption(choices, option, 'answered', 'clarifyOption');
  }
  if (canDelegate) addOption(choices, delegate, 'delegated', 'clarifyDelegate');
  custom.placeholder = choices.childElementCount ? 'Or write your own answer' : 'Write your answer';
  custom.oninput = () => choose(null);
  if (question.resolves_assumptions.some(id => assumptions.find(a=>a.assumption_id===id)?.dependency_type !== 'omission'))
    addOption(actions, 'Reject assumption', 'rejected', 'clarifyReject');
  addOption(actions, 'Skip', 'skipped', 'clarifySkip');
  field.append(prompt, why, choices, custom, actions);
  form.append(field);
  return () => {
    let value = custom.value.trim();
    if (chosen) value = chosen.value;
    const mode = chosen?.mode || (canDelegate && isDelegate(value) ? 'delegated' : value ? 'answered' : 'skipped');
    return {question_id:question.question_id, mode, value:mode === 'answered' ? value : ''};
  };
}

export function showClarification(state, deliver) {
  const root = document.getElementById('clarify');
  const footer = document.getElementById('handoff');
  root.oninput = root.onclick = null;
  root.replaceChildren();
  footer.replaceChildren();
  root.hidden = footer.hidden = !state?.report;
  if (root.hidden) return;
  const report = state.report;
  const questions = report.clarification_questions;
  const prospective = state.prospective || report.reverse_engineering?.analysis_type === 'prospective_assumption_analysis';
  if (prospective) root.append(node('p', 'clarifyNote', 'Prospective analysis'));
  const title = node('h1', '#clarifyTitle', questions.length
    ? 'Preliminary assumptions requiring clarification' : 'No preliminary assumptions made.');
  root.append(title);
  const readers = [];
  if (questions.length) {
    const form = node('form', '#clarifyForm');
    form.onsubmit = event => event.preventDefault();
    questions.forEach((question,i) => readers.push(ask(form,question,report.detected_assumptions,prospective,i,state.quick === 'requested')));
    root.append(form);
  } else {
    if (state.local && state.reason !== 'preference') {
      title.className = 'clarifyNote';
      title.textContent = state.reason === 'limit'
        ? 'The local check found no questions. You can still add details to your prompt.'
        : 'Online review incomplete. The local check found no questions. Try Analyze latest answer again or add details below.';
    } else title.className = 'clarifyClear';
  }
  if (state.checks?.length) {
    const details = node('details','localChecks');
    details.append(node('summary','','Calculation check'));
    for (const fact of state.checks) details.append(node('p','',fact));
    root.append(details);
  }
  const context = node('details','promptDetails');
  const extra = node('textarea','#chatExtra');
  extra.rows = 2;
  extra.dir = 'auto';
  extra.maxLength = 1000;
  extra.placeholder = 'What else should the AI take into account?';
  extra.setAttribute('aria-label','Additional details for your prompt');
  context.append(node('summary','','Add details to the prompt'),extra);
  root.append(context);

  const preview = node('details','#promptPreview');
  const prompt = node('p','#chatPrompt');
  prompt.dir = 'auto';
  preview.append(node('summary','','Preview prompt'),prompt);
  preview.open = state.manual || !questions.length;
  const copy = node('button','#clarifyCopy',state.manual ? 'Copy prompt' : 'Copy');
  copy.type = 'button';
  copy.title = 'Copy prompt';
  const status = node('p','#clarifyStatus');
  status.setAttribute('role','status');
  footer.append(preview,status);
  const bar = node('div','chatButtons');
  const insert = node('button','#clarifyInsert','Insert draft');
  insert.className = 'secondary';
  const send = node('button','#clarifySend','Send to ' + state.site);
  send.className = 'primary';
  send.type = insert.type = 'button';
  if (state.manual) {
    copy.className = 'primary';
    bar.append(copy);
    footer.prepend(node('p','chatHint','Pasted review. Copy your prompt into the chat you choose.'));
  } else {
    bar.append(insert,send);
    footer.prepend(copy);
  }
  footer.append(bar);

  let payload;
  let busy = false;
  let sent = false;
  function update() {
    if (sent || busy) return;
    status.textContent = '';
    status.className = '';
    const responses = readers.map(read=>read());
    const changes = questions.length ? resolveQuestions(state,responses) : [];
    const text = chatMessage(state,changes,extra.value);
    prompt.textContent = text;
    payload = {responses,extra:extra.value,preview:text};
  }
  // Listeners live on this render's controls only, even on repeated reviews.
  root.oninput = update;
  root.onclick = event => { if (event.target.closest('button')) update(); };
  update();
  copy.onclick = async () => {
    status.className = '';
    try {
      await navigator.clipboard.writeText(prompt.textContent);
      status.textContent = 'Prompt copied.';
    } catch {
      preview.open = true;
      window.getSelection().selectAllChildren(prompt);
      status.textContent = 'Use Ctrl+C or ⌘C to copy the selected prompt.';
    }
  };

  async function apply(action) {
    if (busy || sent) return;
    update();
    busy = true;
    const controls = [...root.querySelectorAll('button,textarea'),send,insert];
    for (const control of controls) control.disabled = true;
    status.textContent = action === 'send' ? 'Sending…' : 'Inserting…';
    try {
      const result = await deliver({...payload,action});
      sent = !!result.sent;
      status.textContent = sent ? 'Sent to ' + state.site + '. Follow the reply in your chat.'
        : action === 'send' ? 'Prompt inserted. Press Send in ' + state.site + '.'
        : 'Draft inserted. Review it in ' + state.site + '.';
      if (sent) send.textContent = 'Sent to ' + state.site;
    } catch (error) {
      status.className = 'error';
      status.textContent = error?.message || 'Check the chat box before trying again.';
    } finally {
      busy = false;
      if (!sent) for (const control of controls) control.disabled = false;
    }
  }
  insert.onclick = () => apply('insert');
  send.onclick = () => apply('send');
}
