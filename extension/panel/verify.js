// Show the exact search text before a separate user-initiated Wikipedia request.
// Search results are reading suggestions, never a verdict on the claim.
export function addVerification(article, text) {
  const details = document.createElement('details');
  details.className = 'verify';
  const title = document.createElement('summary');
  title.textContent = 'Verify with Wikipedia';
  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = 'Only these words will go to English Wikipedia. Remove any personal details.';
  const query = document.createElement('input');
  query.type = 'search';
  query.value = text.slice(0, 280);
  query.maxLength = 280;
  query.required = true;
  query.autocomplete = 'off';
  query.setAttribute('aria-label', 'Wikipedia search terms');
  const button = document.createElement('button');
  button.textContent = 'Search Wikipedia';
  button.className = 'secondary';
  const results = document.createElement('div');
  results.setAttribute('aria-live', 'polite');
  label.append(query);
  form.append(label, button, results);
  details.append(title, form);
  article.append(details);

  form.onsubmit = async event => {
    event.preventDefault();
    if (!query.value.trim()) return query.focus();
    button.disabled = true;
    results.textContent = 'Searching…';
    const params = new URLSearchParams({
      action:'query', list:'search', srsearch:query.value.trim(), srprop:'', srlimit:'3', format:'json', origin:'*'
    });
    try {
      const response = await fetch('https://en.wikipedia.org/w/api.php?' + params, {
        credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', signal:AbortSignal.timeout(9000)
      });
      const rows = (await response.json()).query.search;
      results.textContent = rows.length
        ? 'Check these articles and their sources against the claim.'
        : 'No articles found. Try fewer words.';
      for (const row of rows) {
        const link = document.createElement('a');
        link.href = 'https://en.wikipedia.org/?curid=' + Number(row.pageid);
        link.textContent = row.title;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        results.append(link);
      }
    } catch {
      results.textContent = 'Wikipedia is unavailable. Please try again later.';
    } finally {
      button.disabled = false;
    }
  };
}
