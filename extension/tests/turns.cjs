// Offline ChatGPT DOM regressions. Optionally pass another unpacked extension path.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));

const question = 'I want to study 10 hours a day';
const plan = `<p>Build a routine you can maintain for months.</p>
  <p>Aim for <strong>10 hours of focused study</strong>, excluding breaks.</p>
  <h2>Your 10-hour daily study timetable</h2>
  <table><thead><tr><th>Time</th><th>Activity</th><th>Duration</th></tr></thead>
  <tbody><tr><td>7:00 – 9:00 AM</td><td>Study Session 1</td><td>2 hrs</td></tr>
  <tr><td>9:00 – 9:30 AM</td><td>Breakfast / break</td><td>30 min</td></tr></tbody></table>`;
const bubble = `<div class="user-message-bubble-color"><div class="whitespace-pre-wrap">${question}</div></div>`;
const markdown = `<div class="markdown prose">${plan}</div>`;
const standard = `<section data-turn="user">${bubble}</section>
  <section data-turn="assistant">${markdown}<div role="toolbar"><button data-testid="copy-turn-action-button">Copy</button></div></section>`;
const old = '<section data-turn="user">Old question</section><section data-turn="assistant">Old response</section>';
// The same reply can contain multiple text runs and a separate native table.
const prose = plan.slice(0, plan.indexOf('<table>'));
const table = plan.slice(plan.indexOf('<table>'));
const intro = prose.slice(0, prose.indexOf('</p>') + 4);
const rest = prose.slice(intro.length);
const userBubble = `<div data-user-message-bubble>${question}</div>`;
const assistantText = text => `<div data-markdown-text-style="assistant-message">${text}</div>`;
const thread = (content, before = '') => `<!doctype html><meta charset="utf-8">
  <nav><div class="markdown">Private history title</div></nav>${before}
  <main><aside>${old}</aside>${content}
    <div data-testid="sponsored-content"><div class="markdown">Sponsored offer</div></div>
    <form><div id="prompt-textarea" contenteditable="true" class="ProseMirror">My unsent draft</div></form>
  </main>`;
const normalize = text => text.replace(/\s+/g, ' ').trim();

function checkPlan(state) {
  assert.equal(state.count, 1, 'Expected a single visible reply');
  assert.equal(state.waiting, false, 'Completed reply mistaken for new question');
  assert.equal(state.complete, true);
  assert.equal(normalize(state.question), question);
  assert.equal(normalize(state.answer),
    'Build a routine you can maintain for months. Aim for 10 hours of focused study, excluding breaks. ' +
    'Your 10-hour daily study timetable Time Activity Duration 7:00 – 9:00 AM Study Session 1 2 hrs ' +
    '9:00 – 9:30 AM Breakfast / break 30 min');
}

async function snapshot(page) {
  return page.evaluate(() => {
    const adapter = globalThis.parakhSite;
    const latest = adapter.getLatestAnswer();
    return {
      count: adapter.getAnswers().length,
      waiting: !!adapter.waitingForReply(),
      complete: !!latest && adapter.isAnswerComplete(latest),
      question: latest ? adapter.getQuestion(latest) : '',
      answer: latest ? adapter.readAnswer(latest) : ''
    };
  });
}

(async () => {
  const browser = await chromium.launch({
    channel: 'chromium', executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  let failed = 0;
  try {
    const page = await browser.newPage();
    // A secure, intercepted page lets crypto.randomUUID work without network access.
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('https://chatgpt.com/c/offline-fixture');
    for (const file of ['content/site.js', 'adapters/chatgpt.js']) {
      await page.addScriptTag({path: path.join(root, file)});
    }
    async function test(label, html, verify = checkPlan) {
      try {
        await page.setContent(html);
        await verify(await snapshot(page));
        console.log('PASS', label);
      } catch (error) {
        failed++;
        console.error('FAIL', label, error.message);
      }
    }
    await test('study plan with controls, sidebar, ad and composer', thread(standard));
    await test('one turn key groups both speakers, separate text runs and a table', thread(`
      <div data-turn-key="whole-turn">
        ${userBubble}
        <div data-turn-section="disclosure">${assistantText('Private reasoning')}</div>
        <div data-turn-response="answer">
          ${assistantText(intro)}${assistantText(rest)}${table}
        </div>
        <div class="turn-action-controls"><button>Copy</button><span>Rate this answer</span></div>
      </div>
      <div data-chatgpt-composer><div class="whitespace-pre-wrap">Unsent question</div></div>`));
    await test('sidebar layout wraps the main pane and independent turn keys', `
      <div data-testid="sidebar-layout">
        <aside>${old}</aside>
        <div data-app-shell-main-pane>
          <div data-turn-key="one"><div data-markdown-text-tone="user-message">${question}</div></div>
          <div data-turn-key="two"><div data-local-conversation-final-assistant>${plan}</div></div>
        </div>
      </div>`);
    await test('classic markdown and adjacent interactive table', thread(`
      <section data-turn="user">${bubble}</section>
      <section data-turn="assistant">
        <div class="markdown">${prose}</div>
        <div><button>Copy table</button>${table.replace('Time</th>', 'Time<button>Sort</button></th>')}</div>
        <button data-testid="copy-turn-action-button">Copy reply</button>
      </section>`));
    await test('two assistant fragments belong to one keyed reply', thread(`
      ${bubble}
      <div data-turn-key="answer-parts">
        <div data-message-author-role="assistant"><div class="markdown">${intro}</div></div>
        <div data-message-author-role="assistant"><div class="markdown">${rest}${table}</div></div>
      </div>`));
    await test('standalone user bubble and assistant text style', thread(userBubble + assistantText(plan)));
    await test('new speaker markers with no main container', userBubble + assistantText(plan));
    await test('plain bubble and markdown with no turn shells', thread(bubble + markdown));
    await test('preserved whitespace prompt beside markdown',
      thread(`<div class="whitespace-pre-wrap">${question}</div>${markdown}`));
    await test('unmarked section and article with speaker headings',
      thread(`<section><h5 class="sr-only">You said:</h5><p>${question}</p></section>
        <article><h6 class="sr-only">ChatGPT said:</h6>${plan}</article>`));
    await test('custom turn elements with display contents',
      thread(`<chat-message data-message-author-role="user" style="display:contents">${bubble}</chat-message>
        <chat-message data-message-author-role="assistant" style="display:contents">${markdown}</chat-message>`));
    await test('inactive main stays hidden when another main is active',
      thread(standard, `<main aria-hidden="true">${old}</main>`));
    await test('collapsed history is excluded even if it follows the active chat',
      thread(standard + `<details><summary>History</summary>${old}</details><div hidden>${old}</div>`));
    await test('navigation restores the visible conversation without reloading the adapter',
      thread(`<div id="switching" aria-hidden="true">${standard}</div>`), async state => {
        assert.equal(state.count, 0);
        await page.locator('#switching').evaluate(node => node.removeAttribute('aria-hidden'));
        checkPlan(await snapshot(page));
      });
    await test('pending follow-up prevents review of an older answer',
      thread(standard + '<div class="whitespace-pre-wrap">What about evenings?</div>'),
      state => assert.equal(state.waiting, true, 'Latest prompt still awaits an answer'));
    await test('unpaired reply never borrows a question from a previous answer',
      thread(old + `<section data-turn="assistant">${markdown}</section>`),
      state => assert.equal(state.question, ''));
    await test('unrelated text, sidebars and ads never form a chat pair',
      thread('<div class="markdown">Landing page introduction</div>'),
      state => assert.ok(!state.question && !state.answer.includes('Sponsored')));
  } finally {
    await browser.close();
  }
  if (failed) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
