import {progressAfter} from './lib/deadline.js';
import {turnText} from './lib/analysis.js';
import {verifyTurn,mergeChoices,resolveQuestions} from './lib/review.js';
import {chatMessage} from './lib/chat-prompt.js';
import {studyTotal} from './lib/timetable.js';
import {analyze} from './lib/gemini.js';
import {reviewKey, temporaryKey, siteNames, unreadable} from './lib/state.js';

// chrome.storage.local is otherwise accessible to content scripts by default.
chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
// Drop the old v1.0 credential on upgrade. Never migrate user keys to a service.
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove('settings'));
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true});

const inFlight = new Map();
function clearReview(tabId) {
  inFlight.get(tabId)?.abort();
  inFlight.delete(tabId);
  return chrome.storage.session.remove([reviewKey(tabId), temporaryKey(tabId), 'choices:temporary/'+tabId]);
}

async function startReview(tabId, message, site) {
  inFlight.get(tabId)?.abort();
  const controller = new AbortController();
  inFlight.set(tabId, controller);
  const {signal} = controller;
  const skip = new AbortController();
  const onlineSignal = AbortSignal.any([signal,skip.signal]);
  controller.useLocal = id => {
    if (id === message.id) skip.abort();
  };
  // The user can end an online check early. A newer turn cancels the entire
  // operation, including its fallback, so an older result cannot replace it.
  const check = async (localOnly,run) => {
    if (localOnly || skip.signal.aborted) return run(true,signal);
    try {
      return await run(false,onlineSignal);
    } catch (error) {
      if (signal.aborted || !skip.signal.aborted) throw error;
      return run(true,signal);
    }
  };
  const publish = state => {
    if (!signal.aborted) return chrome.storage.session.set({[reviewKey(tabId)]: state});
  };
  const {id, conversation, latest, question, answer = ''} = message;
  const state = {id, conversation, site, latest, manual:!!message.manual, answer:answer?.slice(0, 64000)};
  try {
    if (!question || (!answer && !message.manual)) return await publish({...state, error:unreadable});
    if (!latest) state.earlier = question.length > 140 ? question.slice(0, 137) + '…' : question;
    state.shortened = question.length > 8000 || answer.length > 32000;
    const notifyAt = Date.now()+progressAfter({question,answer:answer || ''},message.supplemental);
    await publish({...state,loading:true,notifyAt});
    const {localOnly,classic} = await chrome.storage.local.get(['localOnly','classic']);
    const schedule = studyTotal(question, answer);
    if (schedule) state.schedule = schedule;
    if (classic && answer && !message.supplemental) {
      const result = await check(localOnly,(local,stop)=>analyze(local,question,answer,stop));
      await publish({...state,...result});
    } else {
      const input = {...state,turn:turnText(question,answer),supplemental:message.supplemental || '',
        handoff:true,round:0,prospective:!answer,revision:crypto.randomUUID(),changes:[]};
      const context = await readChoices(input,tabId);
      const result = await check(localOnly,(local,stop)=>verifyTurn(input,context,[],local,stop));
      await publish({...input,...result});
    }
  } catch (error) {
    await publish({...state, error:error.message});
  } finally {
    if (controller === inFlight.get(tabId)) inFlight.delete(tabId);
  }
}

// Prior clarifications never use the legacy "facts" store. A pasted review is
// isolated. Temporary chats only retain choices until navigation or tab close.
function choiceLocation(state,tabId) {
  const temporary = state.conversation.includes(':temporary/');
  return {area:temporary ? chrome.storage.session : chrome.storage.local,
    key:'choices:' + (temporary ? 'temporary/' + tabId : state.conversation)};
}
async function readChoices(state,tabId) {
  if (state.manual) return [];
  const {area,key} = choiceLocation(state,tabId);
  const stored = (await area.get(key))[key];
  if (stored?.conversation !== state.conversation) return [];
  return stored.rows.filter(r=>r.savedAt > Date.now() - 30*86400000)
    .map(({savedAt,...row})=>row);
}
async function rememberChoices(state,tabId,changes) {
  if (state.manual) return;
  const {area,key} = choiceLocation(state,tabId);
  const update = async () => {
    const record = (await area.get(key))[key];
    const previous = record?.conversation === state.conversation ? record.rows : [];
    const rows = mergeChoices(previous,changes.map(row=>({...row,savedAt:Date.now()})));
    await area.set({[key]:{conversation:state.conversation,rows}});
  };
  return navigator.locks ? navigator.locks.request(key,update) : update();
}

// The panel renders a live preview. A single, explicit action hands exactly
// that text to the selected conversation. This path never contacts Gemini.
async function deliver({tabId,revision,responses,action,extra,preview}) {
  if (!['insert','send'].includes(action)) throw Error('Choose a chat action.');
  const key = reviewKey(tabId);
  const state = (await chrome.storage.session.get(key))[key];
  if (!state?.handoff || !state.report || state.manual || state.revision !== revision || inFlight.has(tabId))
    throw Error('Select the answer again to continue.');
  const rows = state.report.requires_user_input ? resolveQuestions(state,responses) : [];
  const text = chatMessage(state,rows,extra);
  if (preview !== text) throw Error('The prompt changed. Check the preview and try again.');
  const controller = new AbortController();
  inFlight.set(tabId,controller);
  try {
    const result = await chrome.tabs.sendMessage(tabId,{
      type:'apply',id:state.id,text,autoSend:action==='send',handoff:true
    }).catch(()=>null);
    if (!result?.inserted) throw Error(result?.error || 'Refresh the chat page, or copy the prompt.');
    // A storage failure must never invite a second click on Send.
    if (rows.length && !controller.signal.aborted) {
      await rememberChoices(state,tabId,rows).catch(()=>{});
    }
    return result;
  } finally {
    if (inFlight.get(tabId)===controller) inFlight.delete(tabId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type==='deliver' || message.type==='localNow') {
    if (sender.id!==chrome.runtime.id || sender.url?.split('?')[0]!==chrome.runtime.getURL('panel/panel.html') ||
        !Number.isInteger(message.tabId)) return;
    if (message.type==='localNow') {
      inFlight.get(message.tabId)?.useLocal?.(message.id);
      respond(true);
      return;
    }
    deliver(message).then(respond,error=>respond({error:error.message}));
    return true;
  }
  if (!sender.tab || sender.frameId !== 0 || !sender.url) return;
  const url = new URL(sender.url);
  if (url.protocol !== 'https:' || !Object.hasOwn(siteNames, url.hostname)) return;
  const tabId = sender.tab.id;
  if (message.type === 'navigate') {
    clearReview(tabId);
    return;
  }
  if (!['analyze', 'unreadable'].includes(message.type)) return;
  // Preserve the content script's click gesture by opening before any await.
  if (!message.fromPanel) chrome.sidePanel.open({windowId: sender.tab.windowId}).catch(() => {});
  startReview(tabId, message, siteNames[url.hostname]).then(() => respond(true), () => respond(false));
  return true;
});

chrome.tabs.onRemoved.addListener(clearReview);
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') clearReview(tabId);
});
