// Review results disappear with the tab/session. Local storage also remembers dismissed text to suppress repeated guesses.
export const reviewKey = tabId => 'review:' + tabId;
export const temporaryKey = tabId => 'temporary:' + tabId;
export function memory(conversation, tabId) {
  // Chats with no stable URL must not outlive the tab or bleed into new chats.
  if (conversation.includes(':temporary/')) return {area:chrome.storage.session, key:temporaryKey(tabId)};
  return {area:chrome.storage.local, key:'facts:' + conversation};
}
export const unreadable = "Parakh can't read this page yet";
export const siteNames = {
  'chatgpt.com': 'ChatGPT',
  'claude.ai': 'Claude',
  'gemini.google.com': 'Gemini'
};
