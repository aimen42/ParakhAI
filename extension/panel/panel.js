import {showClarification} from './clarify.js';
import {duration} from '../lib/timetable.js';
import {showHistory, rememberFacts, forgetFact} from './history.js';
import {showEditor, edits, includeSaved, addExplanation} from './editor.js';
import {buildCorrection, mergeAssumptions, textKey} from '../lib/analysis.js';
import {memory, reviewKey, unreadable} from '../lib/state.js';
const $ = id => document.getElementById(id);
$('settings').onclick = () => chrome.runtime.openOptionsPage();

let tabId, active;
let autoSend = false;
let localOnly = false;
let acknowledgment, progressTimer;

function setMode(value) {
  localOnly = !!value;
  $('privacy').textContent = localOnly
    ? 'Local review only. Checks common English phrases on this device.'
    : 'Online checks share selected messages, added context and recent choices from this chat with Parakh and Google Gemini.';
}

function explain(message) {
  $('scanError').hidden = !message;
  $('scanError').textContent = message;
}

function updateManual() {
  const hasAnswer = !!$('pasteAnswer').value.trim();
  $('pasteForm').querySelector('[type="submit"]').textContent = hasAnswer
    ? 'Analyze this answer' : 'Review request without a draft';
}
$('pasteAnswer').addEventListener('input', updateManual);
function offerPartial({question, answer}) {
  // Keep both fields together, beside the message explaining what's missing.
  $('scanActions').append($('manual'));
  $('manual').open = true;
  $('pasteQuestion').value = question;
  $('pasteAnswer').value = answer;
  updateManual();
  $('highlightHelp').hidden = true;
  (question ? $('pasteAnswer') : $('pasteQuestion')).focus({preventScroll:true});
  $('scanActions').scrollIntoView({block:'start'});
}

for (const button of document.querySelectorAll('.useHighlight')) {
  button.onclick = async () => {
    const target = tabId;
    const field = $(button.dataset.for);
    const reply = await chrome.tabs.sendMessage(target, {type:'highlight'}).catch(() => null);
    if (target !== tabId) return;
    $('highlightHelp').hidden = !!reply?.text;
    if (!reply?.text) {
      $('highlightHelp').textContent = 'Highlight the text on the chat page first, then click this button again.';
      return;
    }
    field.value = reply.text.slice(0, field.maxLength);
    updateManual();
    field.focus();
  };
}

async function requestScan(message) {
  const target = tabId;
  const previous = active;
  explain('');
  $('analyzeLatest').disabled = true;
  const reply = await chrome.tabs.sendMessage(target,message).catch(() => null);
  if (target !== tabId || previous !== active) return;
  if (!reply?.ok) {
    $('analyzeLatest').disabled = false;
    explain(reply?.error || 'Refresh the chat page, then try again.');
    if (reply?.partial) offerPartial(reply.partial);
    return;
  }
  clearTimeout(acknowledgment);
  acknowledgment = setTimeout(() => {
    if (target === tabId && previous === active) {
      $('analyzeLatest').disabled = false;
      explain('Parakh could not start. Refresh the chat page and try again.');
    }
  },3000);
}
$('analyzeLatest').onclick = () => requestScan({type:'analyzeLatest'});
$('pasteForm').onsubmit = event => {
  event.preventDefault();
  const question = $('pasteQuestion').value.trim();
  const answer = $('pasteAnswer').value.trim();
  if (!question) return explain('Enter your question first.');
  requestScan({type:'manualReview', question, answer, supplemental:$('supplemental').value.trim()});
};

function setBehavior(value) {
  autoSend = !!value;
  $('apply').firstChild.textContent = active?.manual ? 'Copy correction' : 'Apply';
  if (active?.manual) {
    $('behavior').textContent = 'Paste the correction into the chat yourself.';
    $('behavior').classList.remove('auto');
    return;
  }
  $('behavior').textContent = autoSend ? 'Auto-send is on. Apply sends immediately.' : 'Review in the chat box before sending.';
  $('behavior').classList.toggle('auto', autoSend);
}

function updatePrompt() {
  const {rows, dropped} = edits();
  let text = buildCorrection(rows, [...dropped, ...active.repeated]);
  if (active.earlier) {
    text = text.replace('your last answer', () => 'your earlier answer to ' + JSON.stringify(active.earlier));
  }
  $('prompt').textContent = text;
  $('notice').textContent = '';
  $('export').disabled = !rows.length;
  $('apply').disabled = !(rows.length || dropped.length || active.repeated.length);
  $('actions').hidden = $('apply').disabled && !$('items').childElementCount;
  $('guidance').hidden = !$('items').childElementCount;
  // Keep personal corrections below the audit when there were no personal guesses.
  $('personal').classList.toggle('noGuesses', !active.assumptions.length && !active.repeated.length);
}
$('items').addEventListener('edited', updatePrompt);

$('export').onclick = () => {
  const file = new Blob([JSON.stringify({assumptions:edits().rows}, null, 2)], {type:'application/json'});
  const link = document.createElement('a');
  link.download = 'parakh-assumptions.json';
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function notify(text, error = false) {
  $('notice').classList.toggle('error', error);
  $('notice').textContent = text;
}

$('apply').onclick = async () => {
  const review = active;
  const {area, key} = memory(review.conversation, tabId);
  const sendNow = autoSend;
  const {rows, dropped} = edits();
  $('apply').disabled = true;
  if (review.manual) {
    try {
      await navigator.clipboard.writeText($('prompt').textContent);
      notify('Correction copied.');
    } catch {
      $('preview').open = true;
      const selection = window.getSelection();
      selection.selectAllChildren($('prompt'));
      notify('Press Ctrl+C or Command+C to copy the correction.');
    }
    $('apply').disabled = false;
    return;
  }
  const result = await chrome.tabs.sendMessage(tabId, {
    type:'apply', id:review.id, autoSend:sendNow, text:$('prompt').textContent
  }).catch(() => null);
  if (result?.inserted) {
    try {
      await rememberFacts(area, key, review.conversation, rows, dropped);
      const current = (await area.get(key))[key];
      if (review === active && current?.conversation === review.conversation) {
        displayHistory(review, current.rows);
      }
    } catch {
      if (review === active) notify('Applied, but Chrome could not save these facts.', true);
      return;
    }
  }
  if (review !== active) return;
  if (!result?.inserted) {
    notify(result?.error || unreadable, true);
    $('apply').disabled = false;
    return;
  }
  if (sendNow && !result.sent) notify('Correction inserted. Please press Send in the chat.', true);
  else notify(result.sent ? 'Send clicked. Check the chat for the new answer.' : 'Correction added to the chat box.');
};


function displayHistory(state, saved) {
  const {area, key} = memory(state.conversation, tabId);
  showHistory(saved, includeSaved, text => forgetFact(area, key, state.conversation, text));
}

function reviewLink(target, label, count) {
  if (!count) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label + ' ' + count;
  button.onclick = () => {
    const section = $(target);
    if (section instanceof HTMLDetailsElement) section.open = true;
    section.tabIndex = -1;
    section.focus({preventScroll:true});
    section.scrollIntoView({block:'start'});
  };
  $('jump').append(button);
}

function showSchedule(schedule) {
  $('schedule').hidden = !schedule;
  $('schedule').open = false;
  $('blocks').replaceChildren();
  if (!schedule) return;
  const {target, minutes, blocks} = schedule;
  const delta = minutes - target;
  $('schedule').classList.toggle('matches', !delta);
  $('total').textContent = duration(minutes) + ' of study. ' + (delta
    ? duration(Math.abs(delta)) + (delta > 0 ? ' over' : ' under') + ' your ' + duration(target) + ' goal.'
    : 'That matches your goal.');
  for (const block of blocks) {
    const li = document.createElement('li');
    const value = document.createElement('strong');
    value.textContent = duration(block.minutes);
    li.append(block.text, value);
    $('blocks').append(li);
  }
}

function showDismissed(rows) {
  $('dismissed').hidden = !rows.length;
  $('dismissed').open = false;
  $('dismissedCount').textContent = rows.length;
  $('dismissedRows').replaceChildren();
  for (const row of rows) {
    const article = document.createElement('article');
    const title = document.createElement('strong');
    title.dir = 'auto';
    title.textContent = row.text;
    article.append(title);
    addExplanation(article, row);
    $('dismissedRows').append(article);
  }
}

function showReview(state, visible) {
  showSchedule(state.schedule);
  const {overview, conditions = [], missing = [], claims} = state;
  $('summary').hidden = !overview;
  $('summaryTitle').textContent = state.local || state.extractive ? 'From the reply' : 'Parakh’s answer';
  $('overview').textContent = overview || '';
  $('jump').replaceChildren();
  reviewLink('personal', 'Personal', visible.length);
  reviewLink('dependencies', 'Conditions', conditions.length);
  reviewLink('gaps', 'Gaps', missing.length);
  reviewLink('claimSection', 'Claims', claims.length);
  $('dependencies').hidden = !conditions.length;
  $('conditions').replaceChildren();
  for (const condition of conditions) {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    title.dir = 'auto';
    title.textContent = condition.text;
    article.append(title);
    addExplanation(article, condition);
    $('conditions').append(article);
  }
  $('gaps').hidden = !missing.length;
  $('missing').replaceChildren();
  for (const text of missing) {
    const li = document.createElement('li');
    li.dir = 'auto';
    li.textContent = text;
    $('missing').append(li);
  }
}

let revision = 0;
function render(state, context) {
  clearTimeout(progressTimer);
  clearTimeout(acknowledgment);
  active = state;
  showHistory([]);
  showClarification(null);
  setBehavior(autoSend);
  explain('');
  $('analyzeLatest').disabled = !!state?.loading;
  $('scanActions').hidden = !context || !!state?.loading;
  $(state ? 'reviewAction' : 'welcomeAction').append($('scanActions'));
  // Keep paste mode available below a completed review, even if the site only supplied part of the answer.
  $(state?.report ? 'afterReview' : state?.assumptions ? 'editor' : 'scanActions').append($('manual'));
  $('manual').open = false;
  $('pasteForm').reset();
  updateManual();
  $('highlightHelp').hidden = true;
  document.querySelector('main').scrollTop = 0;
  $('actions').hidden = !state?.assumptions;
  $('preview').open = false;
  $('notice').textContent = '';
  $('welcome').hidden = !!state;
  $('review').hidden = !state;
  if (!state) {
    $('welcomeTitle').textContent = context ? 'Review an answer' : unreadable;
    $('welcomeHint').textContent = context
      ? 'Check the assumptions in a reply, then send your clarifications back to the same chat.'
      : 'Open a chat in ChatGPT, Claude or Gemini. Refresh the page if you just installed Parakh.';
    return;
  }
  $('source').hidden = !state.answer;
  $('source').open = false;
  $('sourceTitle').textContent = state.manual ? 'Pasted answer' : state.site + ' answer';
  $('answerText').textContent = state.answer || '';
  $('localNow').hidden = !state.loading || localOnly;
  $('localNow').onclick = () => {
    if (active !== state || !state.loading) return;
    chrome.runtime.sendMessage({type:'localNow',tabId,id:state.id}).catch(()=>{});
  };
  $('status').classList.toggle('loading', !!state.loading);
  $('status').textContent = state.loading ? 'Checking the answer and its assumptions…' : state.error || '';
  if (state.loading && !localOnly && state.notifyAt) {
    progressTimer = setTimeout(() => {
      if (active === state && !localOnly) {
        $('status').textContent = 'Still waiting for Gemini. You can switch to a local check at any time.';
      }
    }, Math.max(0,state.notifyAt-Date.now()));
  }
  $('status').classList.toggle('fallback', !!state.local);
  if (state.local) {
    const reason = state.reason === 'timeout' ? 'The online review stalled. Try Analyze latest answer again. ' :
      state.reason === 'audit' ? 'The revised answer failed a calculation check. ' :
      state.reason === 'limit' ? 'Online review limit reached. Try again later. ' :
      state.reason === 'evidence' ? 'The online review could not be matched to the text. ' :
      state.reason === 'service' ? 'Gemini is unavailable. ' : '';
    $('status').textContent = reason + (state.report ? 'Local review uses limited English patterns.' : 'Local review checks common English phrases only.');
  }
  if (state.quick) $('status').textContent = state.quick === 'requested' ? 'Details requested by ' + (state.manual ? 'the chatbot' : state.site) : 'Quick local check';
  if (state.assumptions && !state.local) $('status').textContent = 'Reviewed by Gemini';
  $('status').classList.toggle('online', !!(state.quick || state.assumptions) && !state.local);
  $('guidance').textContent = 'Check these inferences and add anything Parakh missed. ' +
    (state.manual ? 'Copy them into your correction.' : 'Apply confirms every item you keep.');
  $('shortened').hidden = !state.shortened;
  $('editor').hidden = !state.assumptions;
  if (state.error === unreadable && state.answer) {
    $('status').textContent = 'I found the answer. Add the question that goes with it.';
    offerPartial({question:'',answer:state.answer});
  }
  if (state.report) {
    const target = tabId;
    showClarification(state,async payload=>{
      if (target!==tabId || active!==state) throw Error('The selected tab has changed.');
      const result = await chrome.runtime.sendMessage({type:'deliver',tabId:target,revision:state.revision,...payload});
      if (!result?.inserted) throw Error(result?.error || 'Check the chat box before trying again.');
      return result;
    });
  }
  if (state.assumptions) {
    const visible = state.assumptions.filter(item => !state.rejected.includes(textKey(item.text)));
    const dismissed = state.assumptions.filter(item => state.rejected.includes(textKey(item.text)));
    state.repeated = dismissed.map(item => item.text);
    showDismissed(dismissed);
    const items = mergeAssumptions([], visible);
    showReview(state, items);
    showEditor(items, state.claims);
    $('noClaims').textContent = state.local ? 'Local review didn’t identify a factual claim.' : 'No checkable factual claims were identified.';
    displayHistory(state, state.saved);
    if (state.repeated.length && !visible.length) {
      $('empty').textContent = 'No new assumptions. Apply to reject the earlier guesses again, or add a fact.';
    }
  }
}

async function refresh() {
  const version = ++revision;
  const key = reviewKey(tabId);
  const [context, data] = await Promise.all([
    chrome.tabs.sendMessage(tabId, {type:'inspect'}).catch(() => null),
    chrome.storage.session.get(key)
  ]);
  const state = data[key];
  if (state?.assumptions) {
    const storage = memory(state.conversation, tabId);
    const record = (await storage.area.get(storage.key))[storage.key];
    const saved = record?.conversation === state.conversation ? record : null;
    state.saved = saved?.rows || [];
    state.rejected = saved?.rejected || [];
  }
  if (version !== revision) return;
  render(context && state?.conversation === context.conversation ? state : null, context);
}

// The default panel follows the front tab in this window. A standalone panel
// may point to a specific tab, useful for development and automated checks.
const fixedTab = Number(new URLSearchParams(location.search).get('tabId'));
const [current] = await chrome.tabs.query({active:true, currentWindow:true});
tabId = fixedTab || current?.id;
chrome.tabs.onActivated.addListener(info => {
  if (!fixedTab && info.windowId === current?.windowId) {
    tabId = info.tabId;
    refresh();
  }
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === tabId && change.status === 'complete') refresh();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.localOnly) setMode(changes.localOnly.newValue);
  if (area === 'local' && changes.autoSend) {
    setBehavior(changes.autoSend.newValue);
  }
  if (area === 'session' && changes[reviewKey(tabId)]) refresh();
});
const prefs = await chrome.storage.local.get(['autoSend','localOnly']);
setMode(prefs.localOnly);
setBehavior(prefs.autoSend);
if (tabId) refresh();
