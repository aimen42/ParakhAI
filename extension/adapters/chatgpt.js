(() => {
  // A keyed ChatGPT turn can contain both the user's bubble
  // and the final answer. Older pages usually give each author its own article.
  const shell = '[data-turn="user"], [data-turn="assistant"], [data-turn-id], [data-turn-key], [data-testid^="conversation-turn-"]';
  const user = '[data-user-message-bubble], [data-markdown-text-tone="user-message"], [data-message-author-role="user"], [data-testid="user-message"], [data-testid="user-turn"], .user-message-bubble-color, .bg-user-message';
  const finalAnswer = '[data-turn-response="answer"], [data-local-conversation-final-assistant]';
  const markdown = '[data-markdown-text-style="assistant-message"], .markdown';
  const assistant = finalAnswer + ', [data-message-author-role="assistant"], [data-testid="assistant-message"], [data-testid="assistant-turn"]';
  const body = markdown + ', [data-message-content], [data-testid="message-content"]';
  const questionText = '.whitespace-pre-wrap, [data-markdown-text-tone="user-message"]';
  const copy = '[data-testid="copy-turn-action-button"], button[aria-label="Copy response" i]';
  const feedback = '[data-testid="good-response-turn-action-button"], [data-testid="bad-response-turn-action-button"], button[aria-label="Good response" i], button[aria-label="Bad response" i]';
  const ignored = [
    'aside', 'nav', '[role="navigation"]', '[role="complementary"]', '[role="dialog"]',
    '[hidden]', '[aria-hidden="true"]', '[inert]', 'details:not([open])', '[data-parakh]',
    '[data-testid="sidebar"]', '[data-testid^="sidebar-history"]', '[data-app-action-sidebar-thread-row]',
    '[data-app-shell-page-sidebar="true"]', '[data-app-shell-active-page="false"]',
    '[data-testid^="ad-"]', '[data-testid="ad"]', '[data-testid*="sponsor" i]', '[data-testid*="advert" i]',
    '[data-ad-id]', '[data-ad-slot]', '.sponsored', '.advertisement',
    '[aria-label^="Advertisement" i]', '[aria-label^="Sponsored" i]', '[aria-label="Ad" i]',
    '[data-widget-id]', '[data-testid*="widget" i]', '[data-testid*="carousel" i]',
    '[data-turn-section="disclosure"]', '[data-turn-activity-window]', '[data-turn-activity-spacer]',
    '[data-turn-response="analysis"]', '[data-turn-response="commentary"]', '[data-markdown-file-preview]',
    'form', '[data-chatgpt-composer]', '[contenteditable="true"]', 'textarea', '#prompt-textarea'
  ].join(', ');
  const omit = ignored + ', button, [role="button"], [role="toolbar"], .turn-action-controls, .sr-only, script, style, iframe, svg';
  const visible = node => node.checkVisibility({visibilityProperty:true}) ||
    (getComputedStyle(node).display === 'contents' && !!node.parentElement?.getClientRects().length);
  const available = node => !node.closest(ignored) && visible(node);
  const roots = 'main, [role="main"], #thread, [data-app-shell-main-pane], [data-app-shell-active-page="true"]';

  function conversationRoot() {
    const editors = document.querySelectorAll('#prompt-textarea, [data-chatgpt-composer], form .ProseMirror');
    for (const editor of editors) {
      const root = editor.closest(roots);
      if (root && visible(editor) && available(root) && root.querySelector(shell + ', ' + user + ', ' + assistant + ', ' + markdown)) return root;
    }
    const candidates = [...document.querySelectorAll(roots)].filter(available);
    return candidates.find(root => root.querySelector(shell + ', ' + user + ', ' + assistant + ', ' + markdown)) || candidates[0] || document;
  }

  function parts(node, selector) {
    const found = [];
    for (const part of node.querySelectorAll(selector)) {
      if (!found.at(-1)?.contains(part) && available(part)) found.push(part);
    }
    return found;
  }

  function roleOf(node) {
    if (node.matches('[data-turn="user"], ' + user)) return 'user';
    if (node.matches('[data-turn="assistant"], ' + assistant)) return 'assistant';
    if (node.matches(markdown)) return 'assistant';
    if (node.matches(questionText) && !node.querySelector(assistant + ', ' + markdown)) return 'user';
    if (!node.matches(shell) && node.querySelector(shell)) return '';
    const has = selector => [...node.querySelectorAll(selector)].some(available);
    const fromUser = has(user) || has('[data-testid="edit-turn-action-button"]');
    const fromAssistant = has(assistant) || has(feedback);
    // Descend into combined containers and let each author identify its own block.
    if (fromUser && fromAssistant) return '';
    // A plain preserved-whitespace question can precede the answer in the same shell.
    const prompt = node.querySelector('.whitespace-pre-wrap');
    if (!fromUser && prompt && !prompt.closest(assistant + ', ' + markdown) &&
        (fromAssistant || has(markdown)) && available(prompt)) return '';
    if (fromUser && parts(node, markdown).some(part => !part.closest(user))) return '';
    if (fromUser) return 'user';
    if (fromAssistant) return 'assistant';
    const headings = [...node.querySelectorAll('h5.sr-only, h6.sr-only, [role="heading"].sr-only')];
    if (headings.length === 1) {
      const label = headings[0].textContent.trim();
      if (/^you said\s*:?$/i.test(label)) return 'user';
      if (/^chatgpt said\s*:?$/i.test(label)) return 'assistant';
    }
    if (node.matches(shell) || has(copy)) {
      if (has(markdown)) return 'assistant';
      if (has(questionText)) return 'user';
      if (has(body)) return 'assistant';
    }
    return '';
  }

  // Keep the actual DOM nodes as stable identities for stale-answer checks.
  // Coalesce sibling blocks only within a known turn or a shared markdown parent.
  const fragments = new WeakMap();
  function turns() {
    const root = conversationRoot();
    const result = [];
    const selector = [shell, 'article', 'section', user, assistant, questionText, markdown].join(', ');
    for (const node of root.querySelectorAll(selector)) {
      const previous = result.at(-1);
      if (previous?.node.contains(node) || !available(node) || node.closest('button, [role="toolbar"], .turn-action-controls')) continue;
      if (root === document && node.matches('.whitespace-pre-wrap, .markdown') &&
          !node.matches(user + ', ' + assistant + ', [data-markdown-text-style="assistant-message"]') &&
          !node.closest(shell)) continue;
      const role = roleOf(node);
      if (!role) continue;
      const key = node.closest('[data-turn-key]');
      // Tool updates can also use assistant markdown. Only the final answer
      // belongs in a review when the page explicitly identifies it.
      if (role === 'assistant' && key && !node.closest(finalAnswer) && !node.querySelector(finalAnswer)
          && parts(key, finalAnswer).length) continue;
      if (role === 'assistant' && previous?.role === 'assistant' && !node.matches(shell) &&
          ((key && previous.key === key) ||
          (node.matches(markdown) && previous.node.matches(markdown) && previous.node.parentElement === node.parentElement))) {
        previous.blocks.push(node);
        previous.node = node;
        fragments.set(node, previous.blocks);
      } else {
        fragments.delete(node);
        result.push({node, role, key, blocks:[node]});
      }
    }
    return result;
  }

  // Retain native line breaks and table cells, leaving out toolbars and ads.
  function text(node) {
    if (!node.querySelector(omit)) return node.innerText || '';
    let value = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) value += child.nodeValue;
      else if (child instanceof HTMLElement && !child.matches(omit) && visible(child)) {
        const display = getComputedStyle(child).display;
        const gap = display === 'table-cell' ? '\t' :
          child.tagName === 'BR' || /^(block|table|table-row|list-item|flex|grid)$/.test(display) ? '\n' : '';
        value += gap + text(child) + gap;
      }
    }
    return value;
  }

  function readTurn(node, role) {
    const targets = fragments.get(node) || [node];
    return targets.flatMap(target => {
      if (role === 'user') {
        const bubble = target.matches(user) ? target : parts(target, user)[0] || target;
        const content = parts(bubble, questionText + ', [data-message-content]');
        return content.length ? content : [bubble];
      }
      if (target.matches(finalAnswer + ', ' + markdown)) return [target];
      const final = parts(target, finalAnswer);
      if (final.length) return final;
      const content = parts(target, body + ', table');
      if (content.some(part => !part.matches('table'))) return content;
      const authored = parts(target, assistant);
      return authored.length ? authored : [target];
    }).map(block => text(block).trim()).filter(Boolean).join('\n\n');
  }

  function mountButton(node, host) {
    // Keep extension markup outside the site's markdown so it can't be read back.
    node.querySelectorAll('span[data-parakh]').forEach(clone => clone.remove());
    const action = parts(node, copy + ', ' + feedback)[0];
    if (action) {
      let row = action.parentElement;
      while (row !== node && row.parentElement !== node && row.querySelectorAll('button').length < 2 &&
             !row.parentElement.querySelector(body)) row = row.parentElement;
      if (row === node) action.after(host);
      else row.after(host);
    } else if (node.matches(markdown + ', ' + finalAnswer)) node.after(host);
    else node.append(host);
  }

  globalThis.parakhSite = createParakhSite({
    turns, readTurn, mountButton,
    stop: '[data-testid="stop-button"], button[aria-label^="Stop generating" i], button[aria-label="Stop streaming" i], button[aria-label="Stop response" i]',
    input: '#prompt-textarea, textarea[data-id="root"], [data-chatgpt-composer] .ProseMirror[contenteditable="true"], form .ProseMirror[contenteditable="true"], [data-chatgpt-composer] [contenteditable="true"], [data-chatgpt-composer] textarea[placeholder]',
    send: 'button[data-testid="send-button"], button[aria-label="Send prompt" i], button[aria-label="Send message" i]',
    conversation: path => path.match(/\/c\/([^/]+)/)?.[1]
  });
})();
