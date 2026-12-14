import {textKey} from '../lib/analysis.js';
import {addVerification} from './verify.js';
const $ = id => document.getElementById(id);
const assumptionLabels = {
  unsupported:'Likely guessed', partial:'Partial support', implied:'Strong inference', conflict:'Conflicts with you'
};
const claimLabels = {
  unverified:'Needs evidence', demonstrated:'Shown in answer', overstated:'Overstated', conflict:'Conflicting'
};
// Older reviews may have a color without a stated basis.
const labels = {red:'Likely guessed', amber:'Uncertain', green:'Well supported'};
const items = $('items');
let originals = [];
let removed;

function badge(element, confidence, label) {
  element.className = 'confidence ' + confidence;
  element.textContent = label || labels[confidence];
}

// The original text and its explanation belong only to this review. Neither
// is part of the editable fact that edits() saves or passes to the chat.
export function addExplanation(article, item) {
  if (item.saved || !(item.reason || item.evidence || item.questionEvidence)) return;
  const section = $('explanationTemplate').content.firstElementChild.cloneNode(true);
  const reason = section.querySelector('.reason');
  reason.hidden = !item.reason;
  reason.textContent = item.reason || '';
  const evidence = section.querySelector('.evidence');
  evidence.hidden = !(item.questionEvidence || item.evidence);
  if (!item.questionEvidence || !item.evidence) evidence.querySelector('summary').textContent = 'Show quote';
  for (const [selector, text] of [['.questionQuote', item.questionEvidence], ['.answerQuote', item.evidence]]) {
    const quote = evidence.querySelector(selector);
    quote.hidden = !text;
    quote.querySelector('blockquote').textContent = text || '';
  }
  article.append(section);
  return section;
}

function resize(input) {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

function update() {
  $('count').textContent = items.childElementCount;
  $('undoBar').hidden = !removed;
  $('empty').hidden = !!items.childElementCount;
  $('empty').textContent = originals.length
    ? 'No assumptions kept. Apply to drop the earlier guesses, or add a fact.'
    : 'No assumptions about you were identified.';
  items.dispatchEvent(new Event('edited'));
}

function addRow(item) {
  const row = $('rowTemplate').content.firstElementChild.cloneNode(true);
  const input = row.querySelector('textarea');
  const chip = row.querySelector('.confidence');
  row.dataset.id = item.id;
  row.querySelector('.category').textContent = item.category.replace(/_/g, ' ');
  input.value = item.text;
  const explanation = addExplanation(row, item);
  function markChange() {
    const edited = !item.text || input.value.trim() !== item.text;
    if (explanation) explanation.hidden = edited;
    if (edited) badge(chip, 'green', 'Your fact');
    else if (item.saved) badge(chip, 'green', 'Saved');
    else badge(chip, item.confidence, assumptionLabels[item.basis]);
    resize(input);
  }
  row.querySelector('.edit').onclick = () => {
    input.focus();
    input.select();
  };
  row.querySelector('.remove').onclick = () => {
    removed = {row, next:row.nextElementSibling};
    row.remove();
    update();
  };
  input.oninput = () => {
    markChange();
    update();
  };
  items.append(row);
  markChange();
  return input;
}

export function includeSaved(item) {
  let input = [...items.querySelectorAll('textarea')].find(field => textKey(field.value) === textKey(item.text));
  if (!input) {
    originals.push(item);
    input = addRow(item);
    update();
  }
  input.focus();
  input.scrollIntoView({block:'nearest'});
}

$('add').onclick = () => {
  const input = addRow({id:crypto.randomUUID(), text:'', category:'Context', confidence:'green'});
  update();
  input.focus();
  input.scrollIntoView({block:'nearest'});
};
$('undo').onclick = () => {
  items.insertBefore(removed.row, removed.next);
  removed = null;
  update();
};
window.addEventListener('resize', () => items.querySelectorAll('textarea').forEach(resize));

function showClaims(claims) {
  $('claims').replaceChildren();
  $('noClaims').hidden = !!claims.length;
  $('claimSection').hidden = !claims.length;
  $('claimSection').open = !items.childElementCount;
  $('claimCount').textContent = claims.length;
  for (const claim of claims) {
    const article = document.createElement('article');
    const chip = document.createElement('span');
    badge(chip, claim.confidence, claimLabels[claim.basis]);
    article.append(chip);
    if (claim.needs_source && !claim.basis) {
      const label = document.createElement('span');
      label.className = 'muted';
      label.textContent = 'Needs a source';
      article.append(label);
    }
    const text = document.createElement('p');
    text.className = 'claimText';
    text.dir = 'auto';
    text.textContent = claim.text;
    article.append(text);
    addExplanation(article, claim);
    if (claim.confidence !== 'green') addVerification(article, claim.text);
    $('claims').append(article);
  }
}

export function showEditor(rows, claims) {
  originals = rows;
  removed = null;
  items.replaceChildren();
  rows.forEach(addRow);
  showClaims(claims);
  update();
}

// Compare by id so deleting a row never changes which original an edit replaces.
export function edits() {
  const rows = [];
  const dropped = [];
  for (const row of items.children) {
    const id = row.dataset.id;
    const text = row.querySelector('textarea').value.trim();
    if (!text) continue;
    const original = originals.find(item => item.id === id);
    const confidence = original?.text === text ? original.confidence : 'green';
    rows.push({id, text, category:original?.category || 'context', confidence});
  }
  for (const item of originals) {
    if (!rows.some(row => row.id === item.id && row.text === item.text)) dropped.push(item.text);
  }
  return {rows, dropped};
}
