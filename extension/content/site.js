// Content scripts share an isolated world. Each site supplies only its selectors.
globalThis.createParakhSite = function (config) {
  let ephemeralId = crypto.randomUUID();
  const visible = element => element?.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"]');
  const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  // A selector list alone uses DOM order, which can favor an unrelated editor.
  function first(selector, root = document) {
    for (const part of selector.split(', ')) {
      const match = all(part, root)[0];
      if (match) return match;
    }
    return null;
  }
  const read = element => element?.innerText?.trim() || '';

  function getAnswers() {
    if (config.turns) return config.turns().filter(turn => turn.role === 'assistant').map(turn => turn.node);
    // Some sites include a second matching wrapper inside the same turn.
    return all(config.answers).filter(node => !node.parentElement?.closest(config.answers));
  }
  function getLatestAnswer() {
    return getAnswers().at(-1);
  }
  function readAnswer(node) {
    if (config.readTurn) return config.readTurn(node, 'assistant');
    const parts = all(config.body, node).filter(part => {
      const parent = part.parentElement?.closest(config.body);
      return !parent || !node.contains(parent) || parent === node;
    });
    return (parts.length ? parts.map(read).join('\n\n') : read(node)).trim();
  }
  function getQuestion(node) {
    // Don't silently pair this answer with an earlier turn if a selector breaks.
    if (config.turns) {
      const turns = config.turns();
      const previous = turns[turns.findIndex(turn => turn.node === node) - 1];
      return previous?.role === 'user' ? config.readTurn(previous.node, 'user') : '';
    }
    const before = element => element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
    const previousAnswer = getAnswers().filter(before).at(-1);
    const question = all(config.questions).filter(before).at(-1);
    if (!question || (previousAnswer &&
        !(previousAnswer.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING))) return '';
    return read(question?.querySelector(config.questionBody)) || read(question);
  }
  function lastPrompt() {
    const last = config.turns?.().at(-1);
    return last?.role === 'user' ? config.readTurn(last.node, 'user') : '';
  }
  function streaming() {
    return !!first(config.stop);
  }
  function waitingForReply() {
    return streaming() || config.turns?.().at(-1)?.role === 'user';
  }
  function mountButton(node, host) {
    if (config.mountButton) config.mountButton(node, host);
    else node.after(host);
  }
  function isAnswerComplete(node = getLatestAnswer(), latest = getLatestAnswer()) {
    if (!node || node.closest('[data-is-streaming="true"], [aria-busy="true"], [data-answering="true"], [data-turn-finishing="true"]')
        || node.querySelector('.result-streaming, [data-is-streaming="true"], [data-answering="true"]')) return false;
    return node !== latest || !first(config.stop);
  }
  function resetTemporaryChat() {
    ephemeralId = crypto.randomUUID();
  }
  function getConversationId() {
    const path = location.pathname.replace(/\/+$/, '');
    // A site's new-chat landing page must never share facts with other new chats.
    const key = config.conversation(path) || 'temporary/' + ephemeralId + path;
    return location.hostname + ':' + key;
  }
  function getInputBox() {
    return first(config.input);
  }

  function draft() {
    const box = getInputBox();
    return (box?.value ?? box?.innerText ?? '').replace(/[\u200b\ufeff]/g, '').trim();
  }
  const sameText = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function insertText(text) {
    const box = getInputBox();
    if (!box || box.disabled || box.readOnly) return false;
    box.focus();
    if (box instanceof HTMLTextAreaElement) {
      // Bypass a framework's own value tracker, then notify it of the edit.
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, text);
      box.dispatchEvent(new InputEvent('input', {bubbles:true, data:text, inputType:'insertText'}));
    } else if (box.isContentEditable) {
      // A native edit updates the ProseMirror / Quill document and undo stack.
      const range = document.createRange();
      range.selectNodeContents(box);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand('insertText', false, text) && !draft()) {
        box.textContent = text;
        box.dispatchEvent(new InputEvent('input', {bubbles:true, data:text, inputType:'insertText'}));
      }
    } else return false;
    await wait(100);
    return sameText(draft(), text);
  }

  function composer() {
    return getInputBox()?.closest('form, [data-chatgpt-composer], [data-testid="composer"], input-area-v2, input-area') || document;
  }
  function hasAttachments() {
    const root = composer();
    const files = [...root.querySelectorAll('input[type="file"]')];
    if (files.some(input => input.files?.length)) return true;
    return !!first('[aria-label*="remove file" i], [aria-label*="remove attachment" i], [aria-label*="remove image" i], [data-testid*="remove-file"], [data-testid="attachment-preview"], uploader-preview', root);
  }
  async function clickSend(text, isCurrent) {
    // Sites enable their Send control after the editor state has propagated.
    for (let n = 0; n < 12; n++) {
      if (!isCurrent() || !sameText(draft(), text) || first(config.stop) || hasAttachments()) return false;
      const send = first(config.send, composer());
      if (send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') {
        send.click();
        return true;
      }
      await wait(100);
    }
    return false;
  }
  return {
    getAnswers, getLatestAnswer, readAnswer, getQuestion, isAnswerComplete, getConversationId,
    getInputBox, draft, insertText, clickSend, hasAttachments, resetTemporaryChat,
    waitingForReply, lastPrompt, streaming, mountButton
  };
};
