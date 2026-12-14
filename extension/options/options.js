import {defaults} from '../lib/settings.js';
const $ = id => document.getElementById(id);
const stored = await chrome.storage.local.get({...defaults,classic:false});
$('autoSend').checked = stored.autoSend;
$('localOnly').checked = stored.localOnly;
$('classic').checked = stored.classic;

function updateLabels() {
  $('modeHint').textContent = $('localOnly').checked
    ? 'Check common English phrases on this device. No text goes to Gemini.'
    : 'Gemini is included. Parakh uses a local check if the service is unavailable.';
  $('sendHint').textContent = $('autoSend').checked
    ? 'Apply will send your correction immediately.'
    : 'Leave the message in the chat box for review.';
}
function feedback(message, error = false) {
  $('feedback').classList.toggle('error', error);
  $('feedback').textContent = message;
}
$('autoSend').onchange = $('localOnly').onchange = updateLabels;
$('form').oninput = () => feedback('');
$('form').onsubmit = async event => {
  event.preventDefault();
  try {
    await chrome.storage.local.set({classic:$('classic').checked, autoSend:$('autoSend').checked, localOnly:$('localOnly').checked});
    feedback('Settings saved.');
  } catch {
    feedback('Chrome could not save these settings.',true);
  }
};
updateLabels();

$('clearFacts').onclick = async () => {
  if (!confirm('Clear clarification choices, saved facts and dismissed guesses? Your preferences will stay.')) return;
  const data = await chrome.storage.local.get(null);
  const keys = Object.keys(data).filter(key => key.startsWith('facts:') || key.startsWith('choices:'));
  await chrome.storage.local.remove(keys);
  await chrome.storage.session.clear();
  feedback('Conversation memory cleared.');
};
