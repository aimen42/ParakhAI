(() => {
  const site = globalThis.parakhSite;
  const turns = new Map();
  const quietTime = 1100;
  const unreadable = "Parakh can't read this page yet";
  const waiting = 'Wait for the answer to finish, then try again.';
  let timer;
  let conversation = site.getConversationId();

  let selection;
  let inserting = false;

  async function apply(message) {
    const selected = selection;
    const current = () => selected && selection === selected && message.id === selected.id &&
      selected.conversation === site.getConversationId() && selected.node.isConnected &&
      selected.latest === site.getLatestAnswer() && selected.answer === site.readAnswer(selected.node) &&
      selected.question === site.getQuestion(selected.node);
    if (selected?.sent) return {error:'This prompt has already been sent. Review another answer to continue.'};
    if (!current()) return {error:'The chat changed. Click Parakh on the answer again.'};
    if (inserting || !site.isAnswerComplete()) return {error:'Wait for the chat to finish and try again.'};
    if (!site.getInputBox()) return {error:"Parakh can't read this page yet"};
    if (site.draft() && site.draft() !== selected.previousDraft) {
      return {error:'Your chat box already has a draft. Save or clear it before applying.'};
    }
    if (message.autoSend && site.hasAttachments()) {
      return {error:'Remove pending attachments before sending this prompt.'};
    }
    inserting = true;
    try {
      if (!(site.draft() && selected.previousText === message.text) && !await site.insertText(message.text)) {
        return {error:'Parakh could not confirm the edit. Check the chat box before trying again.'};
      }
      selected.previousDraft = site.draft();
      selected.previousText = message.text;
      const sent = message.autoSend && await site.clickSend(message.text, current);
      if (message.handoff && sent) selected.sent = true;
      return {inserted:true, sent};
    } finally {
      inserting = false;
    }
  }

  // Return a partial pair to the extension UI only. The user can check the
  // captured text and supply a missing piece before any review is sent.
  function incomplete(question = '', answer = '') {
    const error = question ? 'I found your question. If the answer is finished, add it below.' :
      answer ? 'I found the answer. Add the question that goes with it.' :
      'I couldn’t match the messages. Highlight each one in the chat and use the buttons below, or paste both.';
    return {ok:false, error, partial:{question:question.slice(0,8000), answer:answer.slice(0,32000)}};
  }

  async function analyzeLatest() {
    if (site.streaming()) return {ok:false, error:waiting};
    if (site.waitingForReply()) return incomplete(site.lastPrompt());
    const node = site.getLatestAnswer();
    if (!node) return incomplete();
    if (!site.isAnswerComplete(node, node)) return {ok:false, error:waiting};
    const text = site.readAnswer(node);
    if (!text) return incomplete(site.getQuestion(node));
    const prompt = site.getQuestion(node);
    if (!prompt) return incomplete('', text);

    // A panel click can beat the mutation observer on a just-loaded chat.
    // Wait only for the same, unchanged reply to settle. Never switch to a
    // different turn or follow a navigation while fulfilling this click.
    const id = site.getConversationId();
    const turn = turns.get(node);
    if (!turn || turn.text !== text || Date.now() - turn.changed < quietTime) {
      schedule();
      await new Promise(resolve => setTimeout(resolve, quietTime + 240));
      if (id !== site.getConversationId() || site.waitingForReply() || node !== site.getLatestAnswer() ||
          prompt !== site.getQuestion(node) || text !== site.readAnswer(node)) return {ok:false, error:waiting};
    }
    return requestAnalysis(node, true);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === 'highlight') {
      // Read only an intentional selection on this supported page. Avoid
      // grabbing drafts or navigation text. No clipboard permission is used.
      const range = window.getSelection();
      const anchor = range?.anchorNode;
      const focus = range?.focusNode;
      const blocked = 'nav, aside, form, [role="navigation"], [contenteditable="true"], [data-chatgpt-composer], textarea';
      const allowed = node => node && !(node.parentElement?.closest(blocked) || node.closest?.(blocked));
      const text = range && !range.isCollapsed && allowed(anchor) && allowed(focus) ? range.toString().trim() : '';
      respond({text:text.slice(0,32000)});
      return;
    }
    if (message.type === 'manualReview') {
      if (conversation !== site.getConversationId()) {
        respond({ok:false,error:'The chat changed. Please try again.'});
        return;
      }
      // Explicit paste mode never chooses a composer or clicks Send.
      selection = null;
      chrome.runtime.sendMessage({type:'analyze', manual:true, latest:true, fromPanel:true,
        id:crypto.randomUUID(), conversation, question:message.question, answer:message.answer, supplemental:message.supplemental}).catch(() => {});
      respond({ok:true});
      return;
    }
    if (message.type === 'analyzeLatest') {
      analyzeLatest().then(respond, () => respond(incomplete()));
      return true;
    }
    if (message.type === 'apply') {
      apply(message).then(respond, () => respond({error:"Parakh can't read this page yet"}));
      return true;
    }
    if (message.type === 'inspect') {
      respond({conversation: site.getConversationId(), readable: !!(site.getLatestAnswer() || site.getInputBox())});
    }
  });

  function requestAnalysis(node, fromPanel = false) {
    const id = crypto.randomUUID();
    const turn = turns.get(node);
    const answer = node && site.readAnswer(node);
    const ready = answer && node.isConnected && conversation === site.getConversationId() &&
      (fromPanel || turn?.host?.isConnected) && turn?.text === answer &&
      Date.now() - turn.changed >= quietTime && site.isAnswerComplete(node);
    const question = ready && site.getQuestion(node);
    if (!question) {
      if (fromPanel) {
        schedule();
        return {ok:false, error:node && !ready && (answer || !site.isAnswerComplete(node)) ? waiting : unreadable};
      }
      selection = null;
      chrome.runtime.sendMessage({type:'unreadable', id, conversation, answer:ready ? answer.slice(0,32000) : ''}).catch(() => {});
      return {ok:false, error:unreadable};
    }
    const latest = site.getLatestAnswer();
    selection = {id, node, answer, question, conversation, latest};
    chrome.runtime.sendMessage({
      type:'analyze', id, conversation, question, answer, latest:node === latest, fromPanel
    }).catch(() => {});
    return {ok:true};
  }

  function addButton(node) {
    const host = document.createElement('span');
    host.dataset.parakh = '';
    host.style.cssText = 'all:initial;display:inline-flex;align-self:flex-start;margin:8px 0 4px;vertical-align:middle';
    const shadow = host.attachShadow({mode: 'closed'});
    // Build with DOM methods so sites enforcing Trusted Types accept the control.
    const style = document.createElement('style');
    style.textContent = `
      button { display:flex; gap:6px; align-items:center; cursor:pointer;
        padding:5px 10px; border:1px solid #E2E6EA; border-radius:20px; background:white;
        color:#112941; font:600 13px/18px system-ui,sans-serif; box-shadow:0 1px 3px #1129410a; }
      button:hover { background:#FFF6EB; border-color:#FF9933 }
      button:focus-visible { outline:2px solid #FF9933; outline-offset:2px }`;
    const button = document.createElement('button');
    button.type = 'button';
    button.title = 'Review assumptions in this answer with Parakh';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', 16);
    svg.setAttribute('height', 16);
    svg.setAttribute('viewBox', '0 0 24 24');
    for (const [color, d] of [
      ['#FF9933', 'M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3m-8 0H5q-2 0-2-2v-3'],
      ['#112941', 'm7 12 3.5 3.5 6.5-7']
    ]) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('stroke', color);
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-width', '2.6');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.append(path);
    }
    button.append(svg, 'Parakh');
    shadow.append(style, button);
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (event.isTrusted && chrome.runtime?.id) requestAnalysis(node);
    });
    site.mountButton(node, host);
    return host;
  }

  // A stop control is the strongest streaming signal. Also wait for text to settle
  // because controls are sometimes missing or removed ahead of the last tokens.
  function scan() {
    timer = null;
    if (!chrome.runtime?.id) return observer.disconnect();
    const answers = site.getAnswers();
    if (conversation.includes(':temporary/') && turns.size && !answers.some(node => turns.has(node))) {
      site.resetTemporaryChat();
    }
    const id = site.getConversationId();
    if (id !== conversation) {
      conversation = id;
      selection = null;
      chrome.runtime.sendMessage({type:'navigate'}).catch(() => {});
      for (const turn of turns.values()) turn.host?.remove();
      turns.clear();
    }
    const latest = answers.at(-1);
    for (const [node, turn] of turns) {
      if (!answers.includes(node)) {
        turn.host?.remove();
        turns.delete(node);
      }
    }
    const now = Date.now();
    let pending = false;
    for (const node of answers) {
      let turn = turns.get(node);
      if (turn?.host?.isConnected && node !== latest) continue;
      const text = site.readAnswer(node);
      if (!turn || turn.text !== text) {
        turn?.host?.remove();
        turn = {text, changed: now};
        turns.set(node, turn);
      }
      if (!text || !site.isAnswerComplete(node, latest)) {
        turn.host?.remove();
        turn.host = null;
      } else if (now - turn.changed < quietTime) {
        pending = true;
      } else if (!turn.host?.isConnected) {
        // A site may remove our button when it re-renders the native controls.
        // Avoid endlessly fighting the page. Panel analysis still works.
        if ((turn.mounts || 0) >= 4) continue;
        turn.mounts = (turn.mounts || 0) + 1;
        try { turn.host = addButton(node); } catch { turn.host = null; }
      }
    }
    if (pending) schedule();
  }
  function schedule() {
    if (!timer) timer = setTimeout(scan, 180);
  }
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true,
    attributeFilter:['data-is-streaming', 'aria-busy', 'aria-label', 'hidden', 'class', 'data-testid',
      'data-turn', 'data-turn-id', 'data-message-author-role', 'aria-hidden', 'data-turn-key',
      'data-user-message-bubble', 'data-turn-response', 'data-markdown-text-style',
      'data-markdown-text-tone', 'data-local-conversation-final-assistant', 'open', 'inert',
      'data-app-shell-active-page', 'data-answering', 'data-turn-finishing']});
  window.addEventListener('popstate', schedule);
  scan();
})();
