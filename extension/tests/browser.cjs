// Offline MV3 smoke tests. Run with Node and Playwright installed. No account required.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const sites = {
  chatgpt: 'https://chatgpt.com/c/sample-a',
  claude: 'https://claude.ai/chat/sample-b',
  gemini: 'https://gemini.google.com/app/sample-c'
};
const button = 'span[data-parakh]';
const previousQuestion = 'How should I budget for a new farm?';
const previous = 'A mortgage could finance the land.';
const question = 'How should I plan my first growing season on a hillside near the snow line?';
const answer = 'For your large irrigated farm in a cool climate, plan for planting outdoors.';
const ending = 'A late frost can damage young leaves.';
const privateText = 'Private sidebar information';

function fixture(site) {
  const turns = {
    chatgpt: (i, q, a) => `
      <article data-testid="conversation-turn-${2*i-1}" data-turn="user">
        <div data-message-author-role="user"><div class="whitespace-pre-wrap">${q}</div></div>
      </article>
      <article data-testid="conversation-turn-${2*i}" data-turn="assistant">
        <div data-message-author-role="assistant" data-message-id="answer-${i}">
          <div class="markdown prose"><p>${a}</p></div>
        </div>
      </article>`,
    claude: (_, q, a) => `
      <div data-testid="user-message"><p>${q}</p></div>
      <div class="font-claude-response" data-is-streaming="false">
        <div class="standard-markdown"><p>${a}</p></div>
      </div>`,
    gemini: (_, q, a) => `
      <user-query><div class="query-text">${q}</div></user-query>
      <model-response><response-container>
        <message-content><div class="markdown"><p>${a}</p></div></message-content>
      </response-container></model-response>`
  };
  const editors = {
    chatgpt: '<div id="prompt-textarea" contenteditable="true" class="ProseMirror"><p><br></p></div>',
    claude: '<div contenteditable="true" class="ProseMirror" role="textbox"><p><br></p></div>',
    gemini: '<rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"><p><br></p></div></rich-textarea>'
  };
  return `<!doctype html><html><head><meta charset="utf-8">
    <style>
      body { font: 16px system-ui; margin: 20px }
      user-query, model-response, response-container, message-content, rich-textarea { display: block }
      [contenteditable] { min-height: 36px; border: 1px solid gray }
    </style></head><body>
    <aside>${privateText}</aside><main>
      ${turns[site](1, previousQuestion, previous)}
      ${turns[site](2, question, answer).replace('data-is-streaming="false"', 'data-is-streaming="true"')}
      <form onsubmit="return false">${editors[site]}
        <button type="button" class="stop-button" data-testid="stop-button" aria-label="Stop response">Stop</button>
      </form>
    </main></body></html>`;
}

async function finishAnswer(page) {
  await page.evaluate(lastSentence => {
    const replies = document.querySelectorAll('.markdown, .standard-markdown');
    const paragraph = document.createElement('p');
    paragraph.textContent = lastSentence;
    const last = replies[replies.length - 1];
    const article = last.closest('article[data-turn="assistant"]');
    if (article) {
      const additional = document.createElement('div');
      additional.dataset.messageAuthorRole = 'assistant';
      const markdown = document.createElement('div');
      markdown.className = 'markdown';
      markdown.append(paragraph);
      additional.append(markdown);
      article.append(additional);
    } else last.append(paragraph);
    document.querySelector('[data-is-streaming="true"]')?.setAttribute('data-is-streaming', 'false');
    const stop = document.querySelector('button.stop-button');
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'send-button';
    send.dataset.testid = 'send-button';
    send.setAttribute('aria-label', 'Send message');
    send.innerText = 'Send';
    send.disabled = true;
    const editor = document.querySelector('form [contenteditable]');
    editor.addEventListener('input', () => { send.disabled = !editor.innerText.trim(); });
    send.addEventListener('click', () => {
      window.sent = [...(window.sent || []), editor.innerText];
      editor.innerText = '';
      send.disabled = true;
    });
    stop.replaceWith(send);
    // A secondary page editor must never receive the correction.
    const unrelated = document.createElement('div');
    unrelated.contentEditable = 'true';
    unrelated.setAttribute('role', 'textbox');
    unrelated.id = 'title-editor';
    editor.closest('form').before(unrelated);
  }, ending);
}

async function detect(page, site) {
  await page.goto(sites[site]);
  const buttons = page.locator(button);
  // Pause the stream long enough to catch detectors that rely on inactivity alone.
  await page.waitForTimeout(2000);
  assert.equal(await buttons.count(), 1, site + ' should only mark the completed first reply');
  assert.ok((await buttons.first().boundingBox()).y <
    (await page.getByText(question).boundingBox()).y, 'The streaming answer must have no button');
  await finishAnswer(page);
  await buttons.nth(1).waitFor({ state: 'visible', timeout: 6000 });
  assert.equal(await buttons.count(), 2, site + ' should have one button per answer');
  assert.equal(await buttons.nth(0).isVisible(), true);
  console.log('PASS ' + site + ' streaming and multiple completed replies');
}

async function run() {
  const browser = await chromium.launchPersistentContext('', {
    channel: 'chromium', executablePath: process.env.CHROMIUM_PATH, headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--disable-extensions-except=' + root, '--load-extension=' + root,
      '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'
    ]
  });
  const unexpected = [];
  try {
    await browser.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      const site = Object.keys(sites).find(s => new URL(sites[s]).origin === url.origin);
      if (request.resourceType() === 'document' && (site || url.origin === 'https://example.invalid')) {
        return route.fulfill({ contentType: 'text/html', body: fixture(site || 'chatgpt') });
      }
      if (url.pathname !== '/favicon.ico') unexpected.push(url.origin);
      return route.abort();
    });
    browser.setDefaultTimeout(6000);
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.deepEqual(manifest.permissions.slice().sort(), ['activeTab', 'sidePanel', 'storage']);
    assert.deepEqual(manifest.host_permissions.slice().sort(), Object.values(sites).map(url => new URL(url).origin + '/*').sort());
    // Preserve the classic editor regression suite separately from the new default flow.
    await worker.evaluate(()=>chrome.storage.local.set({classic:true}));
    const api = await mockService(worker);
    const chat = await browser.newPage();
    if (process.argv.includes('--medical')) await testMedicalReview(browser,worker,chat,api);
    else if (process.argv.includes('--study')) await testStudyPanel(browser,worker,chat,api);
    else {
      await detect(chat, 'chatgpt');
      if (!process.argv.includes('--detect')) await workflows(browser, worker, chat, api);
    }
    for (const call of await api.calls()) checkRequest(call);
    assert.deepEqual(unexpected, [], 'Unexpected request outside of mocked analysis');
  } finally {
    await browser.close();
  }
}

// Keep the actual MV3 service worker and replace only its network transport.
// The replies mirror the public endpoint, without any live traffic.
async function mockService(worker) {
  await worker.evaluate(() => {
    self.calls = [];
    self.responses = [];
    self.fetch = async (resource, options) => {
      const req = new Request(resource, options);
      self.calls.push({
        url: req.url, method: req.method, data: await req.json(),
        credentials: req.credentials, redirect: req.redirect, headers: [...req.headers.keys()]
      });
      const reply = self.responses.shift();
      if (reply?.offline) throw new TypeError('Failed to fetch');
      if (reply?.malformed) return new Response('{', { headers: { 'Content-Type': 'application/json' } });
      return reply ? Response.json(reply) : new Response(null, { status: 503 });
    };
  });
  return {
    calls: () => worker.evaluate(() => self.calls),
    queue: (...responses) => worker.evaluate(items => { self.responses.push(...items); }, responses)
  };
}

async function openPanel(browser, worker, chat) {
  // Headless Playwright can drive the side panel document in an extension tab.
  const tabId = await worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    return tab.id;
  }, chat.url());
  const panel = await browser.newPage();
  await panel.setViewportSize({ width: 360, height: 720 });
  await panel.goto(new URL('panel/panel.html?tabId=' + tabId, worker.url()).href);
  assert.equal(await panel.locator('#advice').count(), 0);
  return panel;
}

async function clickLatest(chat) {
  await chat.bringToFront();
  await chat.locator(button).last().click();
}

async function workflows(browser, worker, chat, api) {
  const panel = await openPanel(browser, worker, chat);
  const opened = browser.waitForEvent('page');
  await panel.locator('#settings').click();
  const options = await opened;
  await options.waitForURL(new URL('options/options.html', worker.url()).href);
  assert.equal(await options.locator('#provider, #model, #baseUrl, #apiKey, input[type="password"]').count(), 0);
  assert.equal(await options.locator('#autoSend').isChecked(), false);
  await saveSettings(options, false);
  assert.deepEqual(await api.calls(), [], 'Loading chat, panel and Settings must never analyze a turn');
  await api.queue(analysis);
  await clickLatest(chat);
  await panel.waitForFunction(last => document.querySelector('#answerText')?.textContent.includes(last), ending);
  const preview = await panel.locator('#answerText').textContent();
  assert.ok(preview.includes(answer) && !preview.includes(previous) && !preview.includes(privateText));
  // Also check the browser actually opened the native side panel on this user gesture.
  await panel.waitForFunction(async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
    return contexts.some(ctx => ctx.documentUrl === chrome.runtime.getURL('panel/panel.html'));
  });
  console.log('PASS settings without credentials and native side panel opening');
  if (process.argv.includes('--panel')) return;

  await runEditor(browser, worker, chat, panel, options, api);
}

const guesses = ['Large irrigated farm', 'Cool climate', 'Planting outdoors'];
const fixed = ['Two acres, rain-fed', guesses[2], 'Hot climate'];
const confidence = ['red', 'amber', 'green'];
const claim = ending;
const empty = {overview:'The answer gives general guidance.', conditions:[], missing:[], assumptions:[], claims:[]};
const analysis = {
  ...empty, overview:'The answer assumes a large farm with irrigation.',
  assumptions: guesses.map((text, i) => ({
    id:'a'+i, text, confidence:confidence[i], category:'context',
    basis:['unsupported','partial','implied'][i],
    evidence:['large irrigated farm','cool climate','planting outdoors'][i],
    questionEvidence:[undefined,'near the snow line','on a hillside'][i],
    reason:[
      'Your question gives no size or water source.',
      'Snow can suggest cooler weather but leaves the growing season unclear.',
      'A hillside plot makes outdoor planting a strong inference.'
    ][i]
  })),
  claims: [{text:claim, confidence:'amber', needs_source:true, evidence:claim,
    basis:'unverified', reason:'The reply gives no source for the effect of frost.'}]
};
const oneGuess = (text,evidence) => ({...empty, assumptions:[{
  id:'a1',text,evidence,confidence:'red',category:'context',basis:'unsupported',
  reason:'This detail is missing from the question.'
}]});

async function saveSettings(options, autoSend, localOnly = false) {
  await options.locator('#autoSend').setChecked(autoSend);
  if (await options.locator('#localOnly').count()) await options.locator('#localOnly').setChecked(localOnly);
  await options.locator('#save').click();
  await options.waitForFunction(async ({ autoSend, localOnly }) => {
    const stored = await chrome.storage.local.get(['autoSend', 'localOnly']);
    return stored.autoSend === autoSend && !!stored.localOnly === localOnly;
  }, { autoSend, localOnly });
}

function checkRequest(call) {
  const url = new URL(call.url);
  assert.equal(url.protocol, 'https:');
  assert.ok(url.pathname.endsWith('/api/analyze'));
  assert.ok(!url.username && !url.password && !url.search && !url.hash);
  assert.equal(call.method, 'POST');
  assert.equal(call.credentials, 'omit');
  assert.equal(call.redirect, 'error');
  assert.ok(!call.headers.some(name => /authorization|api-key|cookie|token/i.test(name)));
  assert.deepEqual(Object.keys(call.data).sort(), ['answer', 'question']);
}

function checkCall(call, expectedQuestion = question, expectedAnswer = answer + ' ' + ending) {
  checkRequest(call);
  assert.equal(call.data.question, expectedQuestion);
  assert.equal(call.data.answer.replace(/\s+/g, ' '), expectedAnswer);
  for (const text of [privateText, fixed[0]]) assert.ok(!JSON.stringify(call).includes(text));
}

async function runEditor(browser, worker, chat, panel, options, api) {
  const rows = panel.locator('#items textarea');
  await rows.nth(2).waitFor({ timeout: 5000 });
  const values = () => rows.evaluateAll(list => list.map(item => item.value));
  assert.deepEqual(await values(), guesses);
  const dots = await panel.locator('#items .confidence').evaluateAll(items =>
    items.map(item => getComputedStyle(item, '::before').backgroundColor));
  assert.deepEqual(dots, ['rgb(229, 72, 77)', 'rgb(245, 179, 1)', 'rgb(31, 169, 113)']);
  assert.ok(await panel.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
  assert.ok((await panel.locator('#claims').textContent()).includes(claim));
  const calls = await api.calls();
  assert.equal(calls.length, 1);
  checkCall(calls[0]);
  console.log('PASS one analysis request, selected turn only, editable output and confidence colors');
  if (process.argv.includes('--extract')) return;

  assert.deepEqual(await panel.locator('#items .confidence').allTextContents(),
    ['Likely guessed','Partial support','Strong inference']);
  const explanation = panel.locator('#items .explanation').first();
  await explanation.locator('summary').click();
  assert.equal(await explanation.locator('.answerQuote blockquote').innerText(),'large irrigated farm');
  const both = panel.locator('#items .explanation').nth(1);
  await both.locator('summary').click();
  assert.equal(await both.locator('.questionQuote blockquote').innerText(),'near the snow line');
  await rows.first().fill(fixed[0]);
  assert.equal(await explanation.isVisible(),false);
  assert.ok(!(await panel.locator('#prompt').innerText()).includes('Your question gives no size'));
  console.log('PASS grounded labels, original excerpts and hiding evidence for edited facts');
  const remove = panel.getByRole('button', { name: 'Remove assumption' }).nth(1);
  await remove.click();
  await panel.locator('#undo').click();
  assert.equal(await rows.nth(1).inputValue(), guesses[1]);
  await remove.click();
  await panel.locator('#add').click();
  await rows.last().fill(fixed[2]);
  assert.deepEqual(await values(), fixed);
  const editor = chat.locator('form [contenteditable]');
  await editor.fill('Unsent draft');
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({ hasText: /draft/i }).waitFor();
  assert.equal(await editor.innerText(), 'Unsent draft');
  await editor.fill('');
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({ hasText: /added|inserted/i }).waitFor();
  const draft = await editor.innerText();
  const [facts, dropped] = draft.split('Drop the earlier assumptions');
  for (const text of fixed) assert.ok(facts.includes(text));
  for (const text of guesses.slice(0, 2)) assert.ok(dropped.includes(text) && !facts.includes(text));
  assert.match(draft, /Start by stating which assumptions you used/);
  assert.equal(await chat.evaluate(() => window.sent), undefined);
  const stored = await worker.evaluate(async () => Promise.all([
    chrome.storage.local.get(null), chrome.storage.sync.get(null), chrome.storage.session.get(null)
  ]));
  assert.doesNotMatch(JSON.stringify(stored), /"apiKey"|"authorization"/i);
  console.log('PASS keep, edit, delete, add and Apply without sending');
  if (process.argv.includes('--apply')) return;

  await panel.close();
  await chat.reload();
  await finishAnswer(chat);
  await chat.locator(button).nth(1).waitFor();
  assert.equal((await api.calls()).length, 1, 'No analysis on Apply or page reload');
  // Only the outdoor planting inference belongs to the repeated review. Previous
  // corrections stay in history and rejected guesses stay out of the editor.
  await api.queue(analysis);
  const restored = await openPanel(browser, worker, chat);
  await clickLatest(chat);
  await restored.locator('#items textarea').first().waitFor();
  assert.deepEqual(await restored.locator('#items textarea').evaluateAll(list => list.map(i => i.value)), [guesses[2]]);
  assert.equal(await restored.locator('#history details').evaluate(node => node.open), false);
  await restored.locator('#dismissed > summary').click();
  assert.deepEqual(await restored.locator('#dismissedRows strong').allTextContents(),guesses.slice(0,2));
  const prompt = await restored.locator('#prompt').textContent();
  for (const guess of guesses.slice(0,2)) assert.ok(prompt.includes(guess));
  for (const fact of [fixed[0], fixed[2]]) assert.ok(!prompt.includes(fact));
  await restored.locator('#history details > summary').click();
  assert.deepEqual(await restored.locator('#history article > p:first-child').allTextContents(), fixed);
  assert.equal(await restored.locator('#prompt').textContent(), prompt);
  await restored.locator('#history .historyUse').first().click();
  assert.ok((await restored.locator('#prompt').textContent()).includes(fixed[0]));
  assert.ok(!(await restored.locator('#prompt').textContent()).includes(fixed[2]));
  assert.equal((await api.calls()).length, 2);
  checkCall((await api.calls())[1]);
  await checkTools(restored);
  await restored.close();
  console.log('PASS saved facts stay separate until explicitly selected after reload');
  await testMedicalReview(browser,worker,chat,api);
  await testStudyPanel(browser,worker,chat,api);
  await testQuickReview(browser, worker, chat, api, options);
  await saveSettings(options, true);
  await testPaste(browser, worker, chat, api);
  await testOtherSites(browser, worker, chat, api);
  await testTemporaryChat(browser, worker, chat, api);
  options.on('dialog', dialog => dialog.accept());
  await options.locator('#clearFacts').click();
  await options.locator('#feedback').filter({ hasText: /memory cleared/i }).waitFor();
  const remaining = await worker.evaluate(() => chrome.storage.local.get(null));
  assert.ok(!Object.keys(remaining).some(key => key.startsWith('facts:')));
  assert.doesNotMatch(JSON.stringify(remaining), /"apiKey"|"authorization"/i);
  console.log('PASS clear saved facts without storing credentials');
}

async function testPaste(browser, worker, chat, api) {
  const before = (await api.calls()).length;
  await chat.goto(sites.chatgpt + '-paste');
  await finishAnswer(chat);
  const editor = chat.locator('form [contenteditable]');
  await editor.fill('Keep my draft intact');
  const panel = await openPanel(browser, worker, chat);
  // Capture the write without changing the user's system clipboard.
  await panel.evaluate(() => {
    navigator.clipboard.writeText = async value => { window.copied = value; };
  });
  const pastedQuestion = 'Can you adapt this plan to my land?';
  const pastedAnswer = 'Prepare the irrigation system before planting in the cold season.';
  await panel.locator('#manual > summary').click();
  await panel.locator('#pasteQuestion').fill(pastedQuestion);
  await panel.locator('#pasteAnswer').fill(pastedAnswer);
  assert.equal((await api.calls()).length, before);
  await api.queue(oneGuess('I have irrigation','the irrigation system'));
  await panel.locator('#pasteForm button[type=submit]').click();
  await panel.locator('#items textarea').first().fill('Dry, hot climate');
  const copy = panel.locator('#apply');
  assert.equal((await copy.innerText()).trim(), 'Copy correction');
  await copy.click();
  await panel.locator('#notice').filter({ hasText: /copied/i }).waitFor();
  const copied = await panel.evaluate(() => window.copied);
  assert.equal(copied, await panel.locator('#prompt').textContent());
  assert.ok(copied.includes('Dry, hot climate'));
  assert.equal(await editor.innerText(), 'Keep my draft intact');
  assert.equal(await chat.evaluate(() => window.sent), undefined);
  const calls = await api.calls();
  assert.equal(calls.length, before + 1);
  checkCall(calls.at(-1), pastedQuestion, pastedAnswer);
  await panel.close();
  console.log('PASS pasted text copies only, preserving the chat draft even with auto-send enabled');
}

// A current ChatGPT layout can split a single answer over several blocks.
// Sponsored content, action labels and sidebar history are outside that turn.
const studyQuestion = 'Could you suggest a study plan?';
function studyFixture(paragraphs, userQuestion = studyQuestion) {
  return `<!doctype html><meta charset="utf-8">
    <aside><div class="markdown">${privateText}</div></aside>
    <main>
      <section data-turn="user" data-testid="conversation-turn-1">
        <h5 class="sr-only">You said</h5><div class="whitespace-pre-wrap">${userQuestion}</div>
      </section>
      <section data-turn="assistant" data-testid="conversation-turn-2">
        <h6 class="sr-only">ChatGPT said</h6>
        ${paragraphs.map(p => '<div class="markdown prose"><p>' + p + '</p></div>').join('')}
        <div role="toolbar">
          <button data-testid="copy-turn-action-button">Copy</button>
          <button data-testid="good-response-turn-action-button">Good response</button>
        </div>
      </section>
      <section data-testid="sponsored-content" aria-label="Sponsored">
        <div class="markdown">Sponsored study offers</div>
      </section>
      <form><div id="prompt-textarea" contenteditable="true" class="ProseMirror"><p><br></p></div></form>
    </main>`;
}

async function testMedicalReview(browser, worker, chat, api) {
  const url = 'https://chatgpt.com/c/medical-review';
  const conversation = 'chatgpt.com:medical-review';
  const key = 'facts:' + conversation;
  const german = 'Ich lerne Deutsch für die Prüfung.';
  const question = 'What symptoms can a migraine cause?';
  const paragraphs = ['A migraine can cause nausea.', 'If bright light bothers you, a dim room may help.'];
  const review = {
    overview:'The answer lists a possible symptom and gives conditional advice.',
    assumptions:[],
    claims:[{text:paragraphs[0], evidence:paragraphs[0], basis:'unverified', confidence:'amber',
      needs_source:true, reason:'The answer gives no source for the link to nausea.'}],
    conditions:[{text:'Sensitivity to bright light', evidence:'If bright light bothers you',
      reason:'The suggestion only applies if light is uncomfortable.'}],
    missing:['Which other symptoms can a migraine cause?']
  };
  await worker.evaluate(({key, conversation, german}) => chrome.storage.local.set({
    [key]:{conversation, rows:[{id:'a1', text:german, category:'language', confidence:'green'}], rejected:[]}
  }), {key, conversation, german});
  await chat.route(url, route => route.fulfill({contentType:'text/html', body:studyFixture(paragraphs, question)}));
  await chat.goto(url);
  const panel = await openPanel(browser, worker, chat);
  const before = (await api.calls()).length;
  await api.queue(review);
  await panel.locator('#analyzeLatest').click();
  await panel.locator('#empty').filter({hasText:/no assumptions about you/i}).waitFor();
  assert.equal(await panel.locator('#advice').count(), 0);
  assert.equal(await panel.locator('#items textarea').count(), 0);
  assert.equal(await panel.locator('#actions').isVisible(), false);
  assert.equal(await panel.locator('#overview').innerText(), review.overview);
  const condition = await panel.locator('#conditions article').textContent();
  for (const part of Object.values(review.conditions[0])) assert.ok(condition.includes(part), part);
  assert.deepEqual(await panel.locator('#missing li').allTextContents(), review.missing);
  assert.equal(await panel.locator('#claimSection').evaluate(node => node.open), true);
  assert.equal(await panel.locator('#claims .claimText').innerText(), paragraphs[0]);
  assert.equal(await panel.locator('#history details').evaluate(node => node.open), false);
  assert.ok(!(await panel.locator('body').innerText()).includes(german));
  assert.ok(!(await panel.locator('#prompt').textContent()).includes(german));
  await panel.locator('#history details > summary').click();
  assert.ok((await panel.locator('#history').innerText()).includes(german));
  assert.ok(!(await panel.locator('#prompt').textContent()).includes(german));
  await panel.locator('#history .historyForget').click();
  await panel.locator('#history').waitFor({state:'hidden'});
  const memory = await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], key);
  assert.deepEqual(memory.rows, []);
  assert.deepEqual(memory.rejected, []);
  const calls = await api.calls();
  assert.equal(calls.length, before + 1);
  checkCall(calls.at(-1), question, paragraphs.join(' '));
  assert.ok(!JSON.stringify(calls.at(-1)).includes(german));
  await panel.close();
  console.log('PASS English medical review separates claims, conditions and missing details from saved German facts');
}

async function testStudyPanel(browser, worker, chat, api) {
  const schedule = `<div data-testid="sidebar-layout">
    <aside><div data-markdown-text-style="assistant-message">Private history</div></aside>
    <div data-app-shell-main-pane>
      <div data-turn-key="study">
        <div data-user-message-bubble="true">Plan a day of study</div>
        <div data-turn-section="disclosure"><div data-markdown-text-style="assistant-message">Hidden tool output</div></div>
        <div data-turn-response="answer">
          <p data-markdown-text-style="assistant-message">Try this timetable.</p>
          <table><tr><th>Time</th><th>Activity</th></tr><tr><td>7 am</td><td>Study for two hours</td></tr></table>
        </div><div class="turn-action-controls">Rate response</div>
      </div>
      <div data-chatgpt-composer><div contenteditable="true" role="textbox"></div></div>
    </div>
  </div>`;
  const url = 'https://chatgpt.com/c/timetable';
  await chat.route(url, route => route.fulfill({contentType:'text/html', body:schedule}));
  await chat.goto(url);
  const panel = await openPanel(browser,worker,chat);
  const before = (await api.calls()).length;
  await api.queue(oneGuess('I am free in the morning','7 am'));
  // Click as soon as the panel becomes available, before the injected chip settles.
  await panel.locator('#analyzeLatest').click();
  await panel.locator('#items textarea').first().fill('I study after work');
  const calls = await api.calls();
  assert.equal(calls.length, before+1);
  checkCall(calls.at(-1), 'Plan a day of study', 'Try this timetable. Time Activity 7 am Study for two hours');
  assert.equal(await chat.locator(button).count(),1);
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({hasText:/added/}).waitFor();
  assert.match(await chat.locator('[data-chatgpt-composer] [role=textbox]').innerText(),/after work/);
  await panel.close();
  console.log('PASS new ChatGPT combined turn, timetable, early panel click and composer insertion');

  const partialURL = url+'-partial';
  await chat.route(partialURL, route => route.fulfill({contentType:'text/html',
    body:'<main><div data-user-message-bubble>Plan a day of study</div><div id="unmarked">Start the morning with maths.</div></main>'}));
  await chat.goto(partialURL);
  const form = await openPanel(browser,worker,chat);
  await form.locator('#analyzeLatest').click();
  await form.locator('#pasteAnswer').waitFor();
  assert.ok(await form.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
  assert.equal(await form.locator('#pasteQuestion').inputValue(),'Plan a day of study');
  assert.equal(await form.locator('#pasteAnswer').inputValue(),'');
  await chat.bringToFront();
  await chat.locator('#unmarked').evaluate(node => window.getSelection().selectAllChildren(node));
  await form.bringToFront();
  await form.locator('[data-for=pasteAnswer]').click();
  await form.waitForFunction(() => document.querySelector('#pasteAnswer').value.includes('maths'));
  assert.equal((await api.calls()).length,before+1,'Selection must remain local until the user confirms');
  await api.queue(oneGuess('I study maths','maths'));
  await form.locator('#pasteForm button[type=submit]').click();
  await form.locator('#items textarea').first().waitFor();
  assert.equal((await api.calls()).length,before+2);
  checkCall((await api.calls()).at(-1),'Plan a day of study','Start the morning with maths.');
  assert.equal((await form.locator('#apply').innerText()).trim(), 'Copy correction');
  await form.close();
  console.log('PASS incomplete capture prefills question, imports highlighted answer and waits for confirmation');

  const clockURL = url+'-totals';
  const times = ['7:00–9:30 Hardest subject (core EEE: circuits, maths)', '10:00–12:30 Second subject or classes',
    '12:30–2:00 Lunch and rest', '2:00–4:30 Problem solving, assignments, labs',
    '6:00–8:00 Web development practice', '9:00–10:00 Revise the day without looking at notes'];
  await chat.route(clockURL, route => route.fulfill({contentType:'text/html',
    body:studyFixture(times, 'I want to study 10 hours a day')}));
  await chat.goto(clockURL);
  await api.queue({...oneGuess('I study EEE','core EEE'),overview:'Count classes and revision in the daily total.',
    conditions:[{text:'Class time counts.',evidence:'Second subject or classes',reason:'Extra classes would lengthen the day.'}],
    missing:['Is web development part of your goal?']});
  const check = await openPanel(browser,worker,chat);
  await check.locator('#analyzeLatest').click();
  await check.locator('#schedule > summary').click();
  assert.equal(await check.locator('#total').innerText(),'10 h 30 min of study. 30 min over your 10 h goal.');
  assert.equal(await check.locator('#blocks li').count(),5);
  await check.getByRole('button',{name:'Conditions 1'}).click();
  assert.equal(await check.evaluate(()=>document.activeElement.id),'dependencies');
  assert.ok(!(await check.locator('#prompt').textContent()).includes('Class time counts.'));
  assert.equal((await api.calls()).length,before+3);
  await check.close();
  console.log('PASS time calculation, linked conditions and only personal facts in the draft');
}

async function testQuickReview(browser, worker, chat, api, options) {
  const schedule = ['You should study 10 hours a day.', 'Review your progress every week.'];
  const neutral = ['Start with one small project.', 'Review your progress every week.'];
  async function review(id, paragraphs, reply) {
    const before = (await api.calls()).length;
    const url = 'https://chatgpt.com/c/study-' + id;
    await chat.route(url, route => route.fulfill({ contentType: 'text/html', body: studyFixture(paragraphs) }));
    await chat.goto(url);
    await chat.locator('section[data-turn="assistant"] ' + button).waitFor();
    assert.equal(await chat.locator(button).count(), 1);
    // Simulate a host page removing the extension's inline widget on re-render.
    await chat.evaluate(selector => {
      const remove = () => document.querySelectorAll(selector).forEach(node => node.remove());
      new MutationObserver(remove).observe(document.body, { childList: true, subtree: true });
      remove();
    }, button);
    const panel = await openPanel(browser, worker, chat);
    assert.equal((await api.calls()).length, before);
    assert.equal(await chat.locator(button).count(), 0);
    if (reply) await api.queue(reply);
    await panel.locator('#analyzeLatest').click();
    await panel.locator('#editor').waitFor();
    assert.equal((await panel.locator('#answerText').textContent()).replace(/\s+/g, ' '), paragraphs.join(' '));
    const calls = await api.calls();
    assert.equal(calls.length, before + (reply ? 1 : 0));
    if (reply) checkCall(calls.at(-1), studyQuestion, paragraphs.join(' '));
    await panel.locator('#manual > summary').click();
    assert.ok(await panel.locator('#pasteQuestion').isVisible());
    await panel.locator('#manual > summary').click();
    if (reply !== empty) {
      await panel.locator('#status').filter({ hasText: /local/i }).waitFor();
      const fields = panel.locator('#items textarea');
      if (paragraphs === schedule) assert.match(await fields.first().inputValue(), /10 hours a day/i);
      else assert.equal(await fields.count(), 0);
    }
    await panel.close();
  }
  await review('online', schedule, empty);
  await review('network', schedule, { offline: true });
  await review('invalid', neutral, { malformed: true });
  if (await options.locator('#localOnly').count()) {
    await saveSettings(options, false, true);
    await review('local', schedule, null);
  }
  console.log('PASS panel-only analysis, ad exclusion, offline fallback and no client retries');
}

async function testTemporaryChat(browser, worker, chat, api) {
  await worker.evaluate(() => chrome.storage.local.set({autoSend:false}));
  await chat.goto('https://chatgpt.com/?temporary-chat=true');
  await finishAnswer(chat);
  await chat.locator('form [contenteditable]').evaluate(box => {
    const textarea = document.createElement('textarea');
    textarea.id = 'prompt-textarea';
    box.replaceWith(textarea);
  });
  const panel = await openPanel(browser, worker, chat);
  await chat.locator(button).nth(1).waitFor();
  await api.queue(empty, empty);
  await clickLatest(chat);
  await panel.locator('#add').click();
  const fact = 'Temporary greenhouse';
  await panel.locator('#items textarea').fill(fact);
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({hasText:/added|inserted/i}).waitFor();
  assert.ok((await chat.locator('textarea').inputValue()).includes(fact));
  const snapshot = await worker.evaluate(async () => ({
    local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null)
  }));
  assert.ok(!JSON.stringify(snapshot.local).includes(fact));
  assert.ok(JSON.stringify(snapshot.session).includes(fact));

  // Replace the entire transcript in place without changing the landing URL.
  await chat.locator('main').evaluate(node => {
    const next = node.cloneNode(true);
    next.querySelectorAll('[data-parakh]').forEach(host => host.remove());
    next.querySelector('textarea').value = '';
    node.replaceWith(next);
  });
  await chat.locator(button).nth(1).waitFor();
  await clickLatest(chat);
  await panel.locator('#empty').filter({hasText:/no assumptions/i}).waitFor();
  assert.equal(await panel.locator('#items textarea').count(), 0);
  assert.ok(!JSON.stringify(await worker.evaluate(() => chrome.storage.session.get(null))).includes(fact));
  await panel.close();
  console.log('PASS textarea insertion and isolation across temporary chats');
}

async function checkTools(panel) {
  const event = panel.waitForEvent('download');
  await panel.locator('#export').click();
  const file = await event;
  const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.deepEqual(exported.assumptions.map(row => row.text), [guesses[2], fixed[0]]);

  const searches = [];
  await panel.route('https://en.wikipedia.org/w/api.php?*', route => {
    searches.push(new URL(route.request().url()).searchParams.get('srsearch'));
    return route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { query: { search: [{ title: 'Frost', pageid: 123 }] } }
    });
  });
  await panel.locator('#claimSection > summary').click();
  await panel.locator('.verify > summary').click();
  const query = panel.getByRole('searchbox');
  assert.equal(await query.inputValue(), claim);
  assert.equal(await panel.locator('#claims .confidence').innerText(),'Needs evidence');
  await panel.locator('#claims .evidence > summary').click();
  assert.equal(await panel.locator('#claims .answerQuote blockquote').innerText(),claim);
  assert.deepEqual(searches, []);
  await query.fill('Frost');
  await panel.getByRole('button', { name: 'Search Wikipedia' }).click();
  const result = panel.getByRole('link', { name: 'Frost' });
  await result.waitFor();
  assert.equal(await result.getAttribute('href'), 'https://en.wikipedia.org/?curid=123');
  assert.match(await result.getAttribute('rel'), /noopener/);
  assert.deepEqual(searches, ['Frost']);
  console.log('PASS local JSON export and opt-in Wikipedia search');
}

async function testOtherSites(browser, worker, chat, api) {
  // Reuse a tab for a different conversation. Earlier facts must not reappear.
  await chat.goto(sites.chatgpt + '-another');
  await finishAnswer(chat);
  await chat.locator(button).nth(1).waitFor();
  const panel = await openPanel(browser, worker, chat);
  const status = panel.locator('#status');
  const initialCount = (await api.calls()).length;

  await api.queue(empty);
  await clickLatest(chat);
  await panel.getByText(/no (?:unstated |new |hidden )?assumptions/i).first().waitFor();
  assert.equal(await panel.locator('#items textarea').count(), 0);
  assert.equal(await panel.locator('#noClaims').isVisible(),true);
  await panel.locator('#add').click();
  await panel.locator('#items textarea').fill('Sandy soil');
  await chat.locator('form').evaluate(form => {
    const remove = document.createElement('button');
    remove.setAttribute('aria-label', 'Remove file');
    form.append(remove);
  });
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({ hasText:/attachments/i }).waitFor();
  assert.equal(await chat.evaluate(() => window.sent), undefined);
  await chat.locator('[aria-label="Remove file"]').evaluate(button => button.remove());
  await submitAndCheck(chat, panel, 'Sandy soil');
  assert.equal((await api.calls()).length, initialCount + 1);
  console.log('PASS separate conversations, empty list, manual addition and ChatGPT auto-send');

  // An orphaned answer must never be paired with the older user's question.
  await chat.locator('article[data-turn="user"]').last().evaluate(node => node.remove());
  await clickLatest(chat);
  await status.filter({ hasText: 'Add the question' }).waitFor();
  assert.equal(await panel.locator('#pasteQuestion').inputValue(), '');
  assert.ok((await panel.locator('#pasteAnswer').inputValue()).includes(answer));
  assert.equal((await api.calls()).length, initialCount + 1);
  await panel.close();
  await testStaleTurn(browser, worker, chat, api);
  if (process.argv.includes('--persist')) return;

  for (const site of ['claude', 'gemini']) {
    const before = (await api.calls()).length;
    await detect(chat, site);
    const other = await openPanel(browser, worker, chat);
    assert.equal((await api.calls()).length, before);
    await api.queue(analysis);
    await clickLatest(chat);
    const rows = other.locator('#items textarea');
    await rows.nth(2).waitFor();
    assert.deepEqual(await rows.evaluateAll(list => list.map(i => i.value)), guesses);
    await rows.first().fill(fixed[0]);
    await submitAndCheck(chat, other, fixed[0]);
    const calls = await api.calls();
    assert.equal(calls.length, before + 1);
    checkCall(calls.at(-1));
    await other.close();
    console.log('PASS ' + site + ' paired question, answer, editing and auto-send');
  }

  const before = (await api.calls()).length;
  await chat.goto('https://example.invalid/');
  await finishAnswer(chat);
  await chat.waitForTimeout(2000);
  assert.equal(await chat.locator(button).count(), 0);
  assert.equal((await api.calls()).length, before);
  console.log('PASS no injection or extraction on an unsupported site');
}

async function testStaleTurn(browser, worker, chat, api) {
  await chat.goto(sites.chatgpt + '-historical');
  await finishAnswer(chat);
  await chat.locator(button).nth(1).waitFor();
  const panel = await openPanel(browser, worker, chat);
  await api.queue(oneGuess('I can borrow for land','A mortgage'));
  await chat.bringToFront();
  await chat.locator(button).first().click();
  await panel.locator('#items textarea').first().waitFor();
  checkCall((await api.calls()).at(-1), previousQuestion, previous);
  assert.ok((await panel.locator('#prompt').textContent()).includes(previousQuestion));
  assert.equal(await panel.locator('#advice').count(), 0);
  await chat.locator('.markdown').first().evaluate(node => { node.innerText = 'Regenerated reply'; });
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({ hasText: /changed/i }).waitFor();
  assert.equal(await chat.evaluate(() => window.sent), undefined);
  assert.equal((await chat.locator('form [contenteditable]').innerText()).trim(), '');
  await panel.close();
  console.log('PASS missing user turn, historical reply and stale answer protection');
}

async function submitAndCheck(chat, panel, text) {
  await panel.locator('#apply').click();
  await panel.locator('#notice').filter({ hasText: /send clicked/i }).waitFor();
  await chat.waitForFunction(() => window.sent?.length);
  const sent = await chat.evaluate(() => window.sent);
  assert.equal(sent.length, 1);
  assert.equal((await chat.locator('#title-editor').innerText()).trim(), '');
  assert.ok(sent[0].includes(text));
  assert.match(sent[0], /Start by stating which assumptions you used/);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
