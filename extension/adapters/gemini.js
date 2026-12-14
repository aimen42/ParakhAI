globalThis.parakhSite = createParakhSite({
  answers: 'model-response, [data-test-id="model-response"], .model-response-text',
  body: 'message-content, .markdown-main-panel, .markdown, .model-response-text',
  questions: 'user-query, user-query-content, [data-test-id="user-query"]',
  questionBody: '.query-text, .user-query-container, [data-test-id="query-text"]',
  stop: 'button[aria-label^="Stop" i], button.stop-button, button.send-button.stop, button:has([fonticon="stop"])',
  input: 'rich-textarea [contenteditable="true"], .ql-editor[contenteditable="true"], form [role="textbox"][contenteditable="true"], textarea[aria-label*="Gemini" i]',
  send: 'button[aria-label="Send message" i], button[aria-label="Send" i], button.send-button:not(.stop):not(.stop-button)',
  conversation: path => path.match(/\/(?:app\/[^/]+|gem\/[^/]+\/[^/]+)$/)?.[0]
});
