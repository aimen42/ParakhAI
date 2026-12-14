import {mergeAssumptions, textKey} from '../lib/analysis.js';

// Serialize changes across open panels. Always reread before writing so a
// review left open cannot restore facts that have since been forgotten.
function updateMemory(area, key, conversation, change) {
  const write = async () => {
    const record = (await area.get(key))[key];
    const current = record?.conversation === conversation ? record : {};
    const next = change(current.rows || [], current.rejected || []);
    if (next) await area.set({[key]:{conversation, ...next}});
  };
  return globalThis.navigator?.locks ? navigator.locks.request(key, write) : write();
}

export function rememberFacts(area, key, conversation, rows, dropped) {
  return updateMemory(area, key, conversation, (saved, previous) => {
    const changed = new Set(dropped.map(textKey).filter(Boolean));
    const rejected = new Set([...previous, ...changed]);
    const confirmed = rows.map(({id, text, category}) => {
      const normalized = textKey(text);
      changed.add(normalized);
      rejected.delete(normalized);
      return {id, text, category, confidence:'green'};
    });
    const unchanged = saved.filter(row => !changed.has(textKey(row.text)));
    return {rows:mergeAssumptions(unchanged, confirmed), rejected:[...rejected].slice(-200)};
  });
}

export function forgetFact(area, key, conversation, text) {
  return updateMemory(area, key, conversation, (saved, rejected) => {
    const target = textKey(text);
    const rows = saved.filter(row => textKey(row.text) !== target);
    if (rows.length !== saved.length) return {rows, rejected};
  });
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function showHistory(saved, include, forget) {
  const history = document.getElementById('history');
  history.replaceChildren();
  const facts = mergeAssumptions(saved, []);
  history.hidden = !facts.length;
  if (history.hidden) return;

  const details = element('details');
  const summary = element('summary', 'Saved facts');
  const count = element('span', String(facts.length), 'count');
  summary.append(count);
  const help = element('p', 'These facts are from earlier reviews in this chat. Add only the ones you need for this correction.', 'muted');
  const list = element('div');
  details.append(summary, help, list);
  history.append(details);

  for (const {text, category} of facts) {
    const article = element('article');
    const fact = element('p', text);
    fact.dir = 'auto';
    fact.id = 'savedFact' + list.childElementCount;
    const use = element('button', 'Use', 'historyUse');
    const remove = element('button', 'Forget', 'historyForget');
    for (const button of [use, remove]) {
      button.type = 'button';
      button.setAttribute('aria-describedby', fact.id);
    }
    const error = element('p');
    error.setAttribute('role', 'alert');
    article.append(fact, use, remove, error);
    list.append(article);

    use.onclick = () => include({id:crypto.randomUUID(), text, category, confidence:'green', saved:true});
    remove.onclick = async () => {
      use.disabled = remove.disabled = true;
      error.textContent = '';
      try {
        await forget(text);
      } catch {
        error.textContent = 'Could not forget this fact. Try again.';
        use.disabled = remove.disabled = false;
        return;
      }
      if (!history.contains(details)) return;
      article.remove();
      count.textContent = list.childElementCount;
      if (!list.childElementCount) showHistory([]);
    };
  }
}
