globalThis.parakhSite = createParakhSite({
  answers: '[data-testid="assistant-message"], .font-claude-response, [data-is-streaming]:has(.standard-markdown)',
  body: '.standard-markdown, .font-claude-response-body, .prose, .markdown',
  questions: '[data-testid="user-message"], .font-user-message',
  questionBody: '.whitespace-pre-wrap, [data-testid="user-message-text"]',
  stop: 'button[aria-label^="Stop" i], button[data-testid="stop-button"], button[data-testid="stop-response"]',
  input: 'div.ProseMirror[contenteditable="true"], [data-testid="chat-input"][contenteditable="true"], form [role="textbox"][contenteditable="true"], textarea[placeholder*="Claude" i]',
  send: 'button[aria-label="Send message" i], button[aria-label="Send" i], button[data-testid="send-button"]',
  conversation: path => path.match(/\/chat\/([^/]+)/)?.[1]
});
