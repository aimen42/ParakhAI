// Offline Chrome integration. The real worker, side panel, adapter and storage run
// with a fresh profile. Only chat documents and the service transport are mocked.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const question = 'Design an app for sharing a shopping list.';
const draft = 'Use React Native for iOS and Android. Publish it to the app stores.';
const askTitle = 'Preliminary assumptions requiring clarification';
const clearTitle = 'No preliminary assumptions made.';
const platform = {
  key:'platform', assumed_value:'Mobile', assumption:'The draft targets mobile devices.',
  category:'SCOPE', dependency_type:'inferred', evidence_from_draft:'React Native',
  support_from_user_prompt:'', is_root_assumption:true, affected_decisions:['D1','D2'],
  original_scenario:'Native app', alternative_scenario:'Browser app', alternative_interpretations:['Web'],
  material_difference:true, consequence_if_wrong:'People using a browser could not join.',
  difference_in_outcome:'A web version needs browser delivery instead of app stores.',
  scores:{impact:10,uncertainty:10,risk:7,rework:10,user_resolvability:10,question_friction:1},
  resolution:'ASK_USER', essential:false, question:'Where should the app run?',
  options:['Web','Mobile'], why_it_matters:'This changes how people access the list.', allow_delegation:true
};

function result(candidates = []) {
  const decisions = candidates.length ? [
    {decision_id:'D1', decision:'Use a mobile framework', draft_evidence:'React Native',
      supporting_evidence:[], classification:'ASSUMED'},
    {decision_id:'D2', decision:'Publish to app stores', draft_evidence:'Publish it to the app stores.',
      supporting_evidence:[], classification:'ASSUMED'}
  ] : [];
  return {raw:{
    user_intent:question, explicit_requirements:[], verified_context:[], delegated_decisions:[],
    decisions, candidates, external_verification_required:[], safe_defaults:[],
    answer_generator_instructions:'Honor the selected platform.'
  }};
}

const sites = {
  ChatGPT:'https://chatgpt.com/c/',
  Claude:'https://claude.ai/chat/',
  Gemini:'https://gemini.google.com/app/'
};
function fixture(url) {
  const train = url.pathname.endsWith('/train');
  const basic = url.pathname.endsWith('/basic');
  const q = basic ? 'What is 7 × 6?' : train ? 'What are my confirmation chances with WL 126 on Garib Rath?' : question;
  const answer = url.pathname.endsWith('/direct') ? 'Start with one shared list for the household.' : basic ? '42.' : train ? [
    'To estimate it properly, tell me these four things:',
    '1. Train number/name: Which Garib Rath?',
    '2. Journey date: When are you travelling?',
    '3. Current status: GNWL 126, RLWL 126, PQWL 126 or something else?',
    '4. Route: From which station to which station?'
  ].join('<br>') : draft;
  const site = Object.keys(sites).find(key=>url.href.startsWith(sites[key]));
  const turns = {
    ChatGPT:`<section data-turn="user"><div class="whitespace-pre-wrap">${q}</div></section>
      <section data-turn="assistant"><div class="markdown"><p>${answer}</p></div></section>`,
    Claude:`<div data-testid="user-message"><p>${q}</p></div>
      <div class="font-claude-response"><div class="standard-markdown"><p>${answer}</p></div></div>`,
    Gemini:`<user-query><div class="query-text">${q}</div></user-query>
      <model-response><message-content><p>${answer}</p></message-content></model-response>`
  };
  return `<!doctype html><meta charset="utf-8">
    <style>user-query, model-response, message-content {display:block} [contenteditable] {min-height:32px}</style>
    <aside>Private sidebar</aside>
    <main>${turns[site]}
    <form><div ${site==='ChatGPT'?'id="prompt-textarea"':''} class="${site==='Gemini'?'ql-editor':'ProseMirror'}" contenteditable="true"></div>
      <button type="button" data-testid="send-button" aria-label="Send message" disabled>Send</button>
    </form></main>
    <script>
      window.sent = [];
      const editor = document.querySelector('[contenteditable]');
      const send = document.querySelector('button');
      editor.oninput = () => { send.disabled = !editor.innerText.trim(); };
      send.onclick = () => {
        window.sent.push(editor.innerText);
        editor.innerText = '';
        send.disabled = true;
      };
    </script>`;
}

async function test(browser, worker) {
  // Never contact a real service, even on a test failure.
  await worker.evaluate(() => {
    self.log = [];
    self.results = [];
    self.fetch = async (resource, options) => {
      const request = new Request(resource, options);
      const entry = {url:request.url, method:request.method, body:await request.json()};
      self.log.push(entry);
      const result = self.results.shift();
      if (result?.delay) {
        entry.accept = request.headers.get('Accept');
        return new Response(new ReadableStream({
          start(stream) {
            const encode = text => new TextEncoder().encode(text);
            stream.enqueue(encode('  \n'));
            const timer = setTimeout(() => {
              stream.enqueue(encode(JSON.stringify(result.data)));
              stream.close();
            },result.delay);
            request.signal.addEventListener('abort', () => {
              clearTimeout(timer);
              entry.aborted=true;
              stream.error(request.signal.reason);
            });
          }
        }));
      }
      if (result?.stall) return new Promise((_,reject) => {
        request.signal.addEventListener('abort', () => {
          entry.aborted = true;
          reject(request.signal.reason);
        });
      });
      return result ? Response.json(result) : new Response(null,{status:503});
    };
  });
  const calls = () => worker.evaluate(() => self.log);
  const chat = await browser.newPage();
  const editor = chat.locator('[contenteditable]');
  const sent = () => chat.evaluate(() => window.sent);
  let panel;
  async function openChat(id, site='ChatGPT') {
    const before = (await calls()).length;
    await panel?.close();
    const url = sites[site]+id;
    await chat.goto(url);
    await chat.locator('[data-parakh]').waitFor();
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({url}))[0].id, url);
    panel = await browser.newPage();
    await panel.setViewportSize({width:330,height:700});
    // Keep clipboard testing completely inside this fresh profile.
    await panel.addInitScript(() => {
      navigator.clipboard.writeText = async value => { window.copied = value; };
    });
    await panel.goto(new URL('panel/panel.html?tabId='+tabId,worker.url()).href);
    await panel.locator('#analyzeLatest').waitFor();
    assert.equal((await calls()).length,before,'Opening a tab or panel must never call the service');
  }
  const scan = () => panel.locator('#analyzeLatest').click();
  const preview = () => panel.locator('#chatPrompt').evaluate(el => el.value ?? el.textContent);
  const waitStatus = pattern => panel.locator('#clarifyStatus').filter({hasText:pattern}).waitFor();
  const click = id => panel.locator('#clarify'+id).click();
  const normalize = text => text.replace(/\s+/g,' ').trim();
  async function checkPanel(questions) {
    await panel.locator('#clarifyTitle').waitFor();
    assert.equal(await panel.locator('#clarifyTitle').textContent(),questions ? askTitle : clearTitle);
    assert.equal(await panel.locator('.clarifyQuestion').count(),questions);
    assert.equal(await panel.locator('#clarifyForm').count(),questions ? 1 : 0);
    assert.equal(await panel.locator('#clarifyAnswer, #clarifySubmit').count(),0);
    assert.doesNotMatch(await panel.locator('body').innerText(),/priority_score|question_friction|D1|A1|ASK_USER|DISCARD/);
    assert.ok(await panel.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
    assert.deepEqual(await sent(),[]);
    assert.equal(await editor.innerText(),'');
  }
  async function request(reply, questions, action=scan) {
    const index = (await calls()).length;
    await worker.evaluate(reply => self.results.push(reply),reply);
    await action();
    await checkPanel(questions);
    const requests = await calls();
    assert.equal(requests.length,index+1,'Each online review gets one request');
    const {url,method,body} = requests[index];
    const endpoint = new URL(url);
    assert.equal(endpoint.protocol,'https:');
    assert.equal(endpoint.pathname,'/api/clarify');
    assert.equal(method,'POST');
    assert.deepEqual(Object.keys(body).sort(),['answer','changes','checks','context','question','round','supplemental']);
    assert.doesNotMatch(JSON.stringify(body), /Private sidebar|chatgpt\.com|apiKey|authorization/i);
    assert.equal(body.round,0);
    assert.deepEqual(body.changes,[]);
    return body;
  }
  async function start(id,site='ChatGPT') {
    await openChat(id,site);
    const initial = await request(result([platform]),1);
    assert.equal(initial.question,question);
    assert.equal(initial.answer,draft);
    assert.deepEqual(initial.context,[], 'No memory from other chats');
    assert.equal(await panel.locator('.clarifyAssumption').textContent(),platform.assumption);
    assert.equal(await panel.locator('.clarifyPrompt').textContent(),platform.question);
    assert.ok((await panel.locator('.clarifyWhy').textContent()).includes(platform.why_it_matters));
    assert.equal(await panel.locator('#clarifySend').innerText(),'Send to '+site);
  }
  async function sendOnce(match) {
    const count = (await calls()).length;
    const prompt = await preview();
    assert.match(prompt,match);
    assert.doesNotMatch(prompt,/Private sidebar|Honor the selected platform|React Native/);
    assert.deepEqual(await sent(),[]);
    await click('Send');
    await waitStatus(/^Sent to /);
    assert.deepEqual((await sent()).map(normalize),[normalize(prompt)]);
    assert.ok(await panel.locator('#clarifySend').isDisabled(),'A sent prompt cannot be sent twice');
    assert.equal((await calls()).length,count,'Handing off to the chat must never call the service again');
  }

  await start('platform');
  await panel.locator('.clarifyQuestion .evidence summary').click();
  assert.equal(await panel.locator('.clarifyQuestion blockquote').innerText(),platform.evidence_from_draft);
  await panel.getByRole('button',{name:'Web',exact:true}).click();
  const webPrompt = await preview();
  assert.match(webPrompt,/Web/);
  assert.equal(await editor.innerText(),'');
  await click('Insert');
  await waitStatus(/draft inserted/i);
  assert.equal(normalize(await editor.innerText()),normalize(webPrompt));
  assert.deepEqual(await sent(),[]);
  assert.equal((await calls()).length,1);
  await sendOnce(/Web/);
  console.log('PASS insert, then explicitly send the same draft once without a second model call');

  await openChat('platform');
  const repeat = await request(result([platform]),0);
  assert.ok(repeat.context.some(row => row.key === platform.key && row.value === 'Web'));
  await openChat('direct');
  const initial = await request(result(),0);
  assert.deepEqual(initial.context,[]);
  await panel.locator('.promptDetails summary').click();
  await panel.locator('#chatExtra').fill('Allow offline editing');
  await sendOnce(/Allow offline editing/);
  await openChat('ungrounded');
  await request(result([{...platform, evidence_from_draft:'Smart watches only'}]),0);
  console.log('PASS resolved roots stay in their own chat and ungrounded candidates stay hidden');

  for (const [id,site,selector,expected] of [
    ['confirm','Claude','.clarifyOption:text-is("Mobile")',/Mobile/],
    ['delegate','Gemini','.clarifyDelegate',/please choose/i],
    ['skip','ChatGPT','.clarifySkip',/answer varies/i],
    ['reject','ChatGPT','.clarifyReject',/discard.*mobile devices/i],
    ['custom','ChatGPT','.clarifyCustom',/kiosk with a built-in browser/]
  ]) {
    await start(id,site);
    if (id === 'custom') {
      await panel.locator(selector).fill('A kiosk with a built-in browser');
      await panel.locator(selector).press('Enter');
      assert.equal(await editor.innerText(),'');
    } else await panel.locator(selector).click();
    await sendOnce(expected);
    console.log('PASS '+id+' sends only the previewed prompt to '+site+' on an explicit click');
  }

  await start('protected');
  await panel.locator('.clarifyCustom').fill('Browser only');
  await editor.fill('Keep my unsent note');
  await click('Send');
  await waitStatus(/already|existing|draft/i);
  assert.equal(await editor.innerText(),'Keep my unsent note');
  await editor.fill('');
  await chat.locator('form').evaluate(form => {
    const file = document.createElement('button');
    file.setAttribute('aria-label','Remove attachment');
    file.textContent = 'Remove';
    form.append(file);
  });
  await click('Send');
  await waitStatus(/attachment/i);
  assert.equal((await editor.innerText()).trim(),'');
  await chat.locator('[aria-label="Remove attachment"]').evaluate(node => node.remove());
  await chat.locator('.markdown').evaluate(node => { node.textContent = 'New reply'; });
  await click('Send');
  await waitStatus(/changed|again|stale/i);
  assert.deepEqual(await sent(),[]);
  assert.equal((await editor.innerText()).trim(),'');
  console.log('PASS draft, attachment and stale reply protection');

  await openChat('prospective');
  await panel.locator('#manual > summary').click();
  await panel.locator('#pasteQuestion').fill('How should I share a shopping list?');
  assert.equal(await panel.locator('#pasteAnswer').inputValue(),'');
  const noDraft = await request(result(),0,() => panel.locator('#pasteForm button[type="submit"]').click());
  assert.equal(noDraft.answer,'');
  assert.equal(noDraft.question,'How should I share a shopping list?');
  assert.match(await panel.locator('#clarify').innerText(), /Prospective analysis/i);
  assert.equal(await panel.locator('#clarifySend:visible, #clarifyInsert:visible').count(),0);
  await click('Copy');
  await waitStatus(/copied/i);
  assert.equal(await panel.evaluate(() => window.copied),await preview());
  assert.match(await preview(),/How should I share a shopping list/);
  assert.equal(await editor.innerText(),'');
  assert.deepEqual(await sent(),[]);
  console.log('PASS manual review can only copy its standalone prompt');

  const before = (await calls()).length;
  for (const id of ['basic','train']) {
    await openChat(id);
    const start = Date.now();
    await scan();
    await checkPanel(id==='train' ? 2 : 0);
    const ms = Date.now()-start;
    assert.ok(ms < 1800,'Expected quick local review, took '+ms+'ms');
    assert.equal((await calls()).length,before);
    console.log('PASS '+id+' local review made no service request ('+ms+' ms after click)');
    if (id==='basic') {
      await chat.locator('form button').evaluate(node => node.remove());
      await click('Send');
      await waitStatus(/press send/i);
      assert.deepEqual(await sent(),[]);
      assert.equal(normalize(await editor.innerText()),normalize(await preview()));
    }
  }
  await panel.locator('.clarifyQuestion').filter({hasText:/train number/i}).locator('.clarifyCustom').fill('12909, 20 Dec, Mumbai to Delhi');
  await panel.locator('.clarifyQuestion').filter({hasText:/waitlist code/i}).locator('.clarifyCustom').fill('GNWL');
  assert.match(await preview(),/GNWL/);
  assert.match(await preview(),/chances of confirmation/i);
  await sendOnce(/12909, 20 Dec, Mumbai to Delhi/);
  assert.equal((await calls()).length,before);
  console.log('PASS waitlist details go to the original chat without asking Gemini for odds');

  await openChat('early-local');
  await request({stall:true},1,async()=>{
    await scan();
    await panel.locator('#localNow').waitFor();
    await panel.waitForTimeout(150);
    await panel.locator('#localNow').click();
  });
  assert.equal((await calls()).at(-1).aborted,true);
  await panel.locator('.promptDetails summary').click();
  await panel.locator('#chatExtra').fill('I have a limited budget.');
  await panel.locator('#chatExtra').press('Enter');
  assert.deepEqual(await sent(),[]);
  await sendOnce(/I have a limited budget/);
  console.log('PASS early local check cancels the request and includes only visible extra details');

  await openChat('slow');
  const startTime = Date.now();
  await request({delay:5200,data:result([platform])},1,async()=>{
    await scan();
    await panel.locator('#status').filter({hasText:'Still waiting for Gemini'}).waitFor();
    assert.ok(await panel.locator('#localNow').isVisible());
  });
  const requestLog = (await calls()).at(-1);
  assert.equal(requestLog.aborted,undefined);
  assert.equal(requestLog.accept,'application/json; wait=stream');
  assert.equal(await panel.locator('.clarifyAssumption').textContent(),platform.assumption);
  assert.doesNotMatch(await panel.locator('#status').textContent(),/waiting|timed out|local|stalled/i);
  console.log('PASS slow Gemini result after progress notice ('+(Date.now()-startTime)+' ms after click)');

  // Add the very next turn without reloading either the panel or the chat.
  await chat.locator('main form').evaluate(form=>form.insertAdjacentHTML('beforebegin',
    '<section data-turn="user"><div class="whitespace-pre-wrap">Can I share it with colleagues?</div></section>'+
    '<section data-turn="assistant"><div class="markdown"><p>Give all colleagues edit access.</p></div></section>'));
  await chat.locator('[data-parakh]').nth(1).waitFor();
  const access = {...platform,key:'access',assumption:'All colleagues can change the list.',
    evidence_from_draft:'Give all colleagues edit access.',assumed_value:'Editors',
    affected_decisions:['D1'],question:'Who can change the list?',options:['Only me','All colleagues'],
    original_scenario:'Everyone edits',alternative_scenario:'Only I can edit',alternative_interpretations:['Read only'],
    consequence_if_wrong:'Other people can change the list.',difference_in_outcome:'Readers cannot edit.',
    why_it_matters:'This changes the permissions you need.'};
  const followup=result([access]);
  followup.raw.user_intent='Share the list with colleagues';
  followup.raw.decisions=[{decision_id:'D1',decision:'Allow edits',draft_evidence:access.evidence_from_draft,
    classification:'ASSUMED',supporting_evidence:[]}];
  const second = await request(followup,1,async()=>{
    await scan();
    await panel.locator('#sourceTitle').waitFor();
    await panel.waitForFunction(()=>document.querySelector('#answerText').textContent.includes('edit access'));
  });
  assert.equal(second.question,'Can I share it with colleagues?');
  assert.equal(second.answer,'Give all colleagues edit access.');
  assert.equal(await panel.locator('.clarifyAssumption').textContent(),access.assumption);
  assert.equal(await panel.locator('.clarifyPrompt').textContent(),access.question);
  console.log('PASS same chat shows a different assumption for the next question after a slow reply');

  await openChat('direct');
  await worker.evaluate(()=>self.results.push({error:'limit',status:429}));
  await scan();
  await panel.locator('#status').filter({hasText:'Online review limit reached'}).waitFor();
  assert.doesNotMatch(await panel.locator('body').innerText(),/No preliminary assumptions made|timed out/i);
  assert.ok(await panel.locator('#analyzeLatest').isEnabled());
  console.log('PASS streamed quota response stays distinct from an all-clear or timeout');

}

async function main() {
  const browser = await chromium.launchPersistentContext('', {
    channel:'chromium', executablePath:process.env.CHROMIUM_PATH, headless:true,
    ignoreDefaultArgs:['--disable-extensions'],
    args:['--disable-extensions-except='+root,'--load-extension='+root,
      '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    browser.setDefaultTimeout(8000);
    await browser.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      if (request.resourceType() === 'document' && Object.values(sites).some(prefix=>url.href.startsWith(prefix))) {
        return route.fulfill({contentType:'text/html', body:fixture(url)});
      }
      return route.abort();
    });
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    await test(browser,worker);
  } catch (error) {
    for (const page of browser.pages()) {
      if (page.url().startsWith('chrome-extension:')) console.error('Visible panel:',await page.locator('body').innerText());
    }
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
