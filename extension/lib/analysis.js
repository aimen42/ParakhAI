// Preserve both the opening context and the conclusion in very long turns.
function clip(text, limit) {
  if (text.length <= limit) return text;
  const gap = '\n[...omitted...]\n';
  const half = Math.floor((limit - gap.length) / 2);
  const start = text.slice(0, half).replace(/[\uD800-\uDBFF]$/, '');
  const end = text.slice(-half).replace(/^[\uDC00-\uDFFF]/, '');
  return start + gap + end;
}

export function turnText(question, answer) {
  return { question:clip(question,8000), answer:clip(answer,32000) };
}

const invalid = () => new Error('The provider returned an invalid analysis.');

function requiredText(value) {
  if (typeof value !== 'string' || !value.trim()) throw invalid();
  return value.trim();
}

const assumptionColors = {unsupported:'red', partial:'amber', implied:'green', conflict:'red'};
const claimColors = {unverified:'amber', overstated:'red', conflict:'red', demonstrated:'green'};
const spaces = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

function readItem(item, colors, source) {
  if (!['green', 'amber', 'red'].includes(item?.confidence)) throw invalid();
  const row = {text:requiredText(item.text), confidence:item.confidence};
  // Old exported data has no basis. New online reviews require matching
  // excerpts from the exact pair we sent, including its clipping boundaries.
  if (!source && item.basis === undefined) return row;
  if (!Object.hasOwn(colors,item.basis) || colors[item.basis] !== row.confidence) throw invalid();
  row.basis = item.basis;
  row.evidence = requiredText(item.evidence);
  row.reason = requiredText(item.reason);
  if (item.questionEvidence) row.questionEvidence = requiredText(item.questionEvidence);
  if (source) {
    if (!source.answer.includes(spaces(row.evidence))) throw invalid();
    if (row.questionEvidence && !source.question.includes(spaces(row.questionEvidence))) throw invalid();
    if (colors === assumptionColors && row.basis !== 'unsupported' && !row.questionEvidence) throw invalid();
  }
  return row;
}

// Validate even a successful service response before showing it in the panel.
export function parseAnalysis(rawString, turn) {
  const source = turn && {question:spaces(turn.question),answer:spaces(turn.answer)};
  let json = requiredText(rawString);
  if (json.startsWith('```') && json.endsWith('```')) {
    json = json.slice(3, -3).trim().replace(/^json/i, '').trim();
  }
  let result;
  try {
    result = JSON.parse(json);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(result?.assumptions) || !Array.isArray(result?.claims)) throw invalid();

  const assumptions = result.assumptions.map(item => ({
    ...readItem(item, assumptionColors, source), id: requiredText(item.id), category: requiredText(item.category)
  }));
  const claims = result.claims.map(item => {
    if (typeof item?.needs_source !== 'boolean') throw invalid();
    return { ...readItem(item, claimColors, source), needs_source: item.needs_source };
  });
  // Older reviews can lack the summary. Reject malformed or ungrounded new sections.
  if (result.overview === undefined) return { assumptions, claims };
  const overview = requiredText(result.overview);
  if (!Array.isArray(result.conditions) || !Array.isArray(result.missing)) throw invalid();
  const conditions = result.conditions.map(item => {
    const evidence = requiredText(item?.evidence);
    if (source && !source.answer.includes(spaces(evidence))) throw invalid();
    return {text:requiredText(item.text), evidence, reason:requiredText(item.reason)};
  });
  return { assumptions, claims, overview, conditions, missing:result.missing.map(requiredText) };
}

// Compare formatting variants, leaving the original wording intact for editing.
export function textKey(text) {
  return text.normalize().trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.。।]+$/, '');
}

export function mergeAssumptions(saved, extracted) {
  const ids = new Set();
  const seen = new Set();
  const items = [];
  for (const item of [...saved, ...extracted]) {
    const key = textKey(item.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    // Model ids often restart at a1 on every turn. Keep saved ids stable.
    let id = item.id;
    let suffix = 2;
    while (ids.has(id)) id = item.id + '-' + suffix++;
    ids.add(id);
    items.push({ ...item, id });
  }
  return items;
}

export function buildCorrection(finalItems, droppedTexts) {
  const facts = new Map();
  const dropped = new Map();
  for (const { text } of finalItems) {
    const key = textKey(text);
    if (key) facts.set(key, text.trim());
  }
  // A deleted or edited fact may have been kept in another row.
  for (const text of droppedTexts) {
    const key = textKey(text);
    if (key && !facts.has(key)) dropped.set(key, text.trim());
  }

  const quote = items => [...items.values()].map(text => JSON.stringify(text)).join(', ');
  const lines = [facts.size
    ? 'Redo your last answer using ' + quote(facts) + ' as confirmed facts.'
    : 'Redo your last answer without guessing unstated details about me.'];
  if (dropped.size) lines.push('Drop the earlier assumptions ' + quote(dropped) + '.');
  lines.push('Start by stating which assumptions you used.');
  return lines.join(' ');
}
