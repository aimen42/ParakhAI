# Parakh 2.1.1

Parakh checks which assumptions matter and prepares a follow-up for the same conversation. ChatGPT, Claude or Gemini writes the next answer in your chat. The developer provides online review through Parakh’s service. Users do not need a key or a build step.

[Start](docs/start.png) · [Train example](docs/train.png) · [One question](docs/example.png) · [Preview and insert](docs/revised.png) · [No questions](docs/health.png)

## Update or install

- **Updating an unpacked copy** — Extract the ZIP. Copy the contents of the new Parakh folder into the existing folder, replacing older files. Open `chrome://extensions`, click **Reload** on Parakh, confirm version **2.1.1** and refresh your chat tabs. Start a fresh review.
- **First installation** — Unzip and keep the Parakh folder on your computer. Open `chrome://extensions` in Chrome 116 or newer. Enable **Developer mode**, click **Load unpacked** and select the Parakh folder containing `manifest.json`. Pin Parakh if you want quick access.
- **Settings** — Use the gear in the panel. Online review is the default. Auto-send and the classic editor are off. [View settings](docs/settings.png).

## Review a reply

1. In ChatGPT, [Claude](https://claude.ai/) or [Gemini](https://gemini.google.com/), wait for a reply to finish. Click **Parakh** near that reply. You can also open Parakh from Chrome’s Extensions menu and click **Analyze latest answer**.
2. Expand the source at the top to check the selected text. Parakh considers the associated prompt, the reply and recent clarification choices for this conversation. It does not automatically send the entire chat. To provide earlier requirements or excerpts from files or test results, use **Paste or highlight text** and the optional context field.
3. When no personal clarification is needed, Parakh shows **No preliminary assumptions made.** The original reply remains in your chat. You can leave it there, add details or ask the chatbot to recheck it. This message does not certify the answer.
4. When a choice could change the result, Parakh explains why. You can pick an option, type your response, reject a mistaken premise or delegate an appropriate choice. **Skip** and blank fields request a conditional answer. You can also use **Add details to the prompt**.
5. **Preview prompt** shows the exact message. **Send to ChatGPT**, **Send to Claude** or **Send to Gemini** clicks Send in the original chat. **Insert draft** puts the prompt in that chat box so you can edit it before sending. Choosing an option or typing a response never sends a message. The preview updates on your device, without another model request.
6. If you have a draft, save or clear it first. Remove pending attachments before sending. If the chat changed, review the reply again. If Parakh cannot find an enabled Send control, check the inserted text and send it from the chat. **Copy** also lets you paste the message yourself.

**Paste or highlight text** works without a matching chat. You can also enter just your question and choose **Review request without a draft** for prospective analysis. These reviews use **Copy prompt** only. The prompt includes your question and any additional context you pasted. These reviews do not use conversation memory.

## Speed and fallback

Parakh recognizes short English greetings, spelling, simple definitions and arithmetic locally when the wording fits. It can also collect missing train and waitlist details when the reply explicitly asks for them. In the train example, a supplied position of WL 126 is kept in the original conversation. Only the missing details go into the follow-up. Parakh does not predict the odds itself.

Other reviews make one request. After four seconds for a short check or ten seconds for a complex one, the panel displays a progress message and continues waiting. You can start a review on another reply from its Parakh button. A late result from an older review cannot overwrite the current one.

The online request stops if you switch to the local check, navigate away, start a new review, or reach a 100-second connection safeguard. Network errors and usage limits can also interrupt online reviews. If the online review fails, you can retry it using **Analyze latest answer**.

**Use local check now** stops waiting for the service and immediately uses the local review. A request may already have reached the service. Enable **Local review only** in Settings before running a review to keep the check on your device. Limited English patterns can miss assumptions. In either case, add any missing context in the panel before sending.

## What changes a question

A request for a shared shopping list does not establish where it must run. Native notifications, mobile clients and app store distribution can all depend on one platform choice. If you choose a browser, the revised design should address browser navigation, data sharing and hosting. If you already specified web access or delegated the platform, Parakh should proceed immediately.

A symptom list can explain a condition without diagnosing a person. General questions usually need no personal details. Public factual issues are kept separate from preference questions.

## Verification and limitations

- The worker constructs the [structured report](docs/example-report.json) in the extension. It validates exact draft quotations with whitespace normalization, links related decisions to their root, and computes the six-factor priority score. The model supplies estimates. They are heuristics, not measured probabilities. A high score alone cannot force a question. Discarded items and scoring stay out of the panel.
- The score uses 35% impact, 20% uncertainty, 20% risk, 15% rework, 10% user resolvability and a deduction of 15% question friction. Scores are clamped to 0–10. Ordinarily a question needs a score of 7 or more. Essential safety or feasibility constraints can qualify below that threshold. Parakh prefers up to three questions and can include more independent essential issues.
- The follow-up addresses the selected question, your visible responses, any reproducible checks and extra details you enter. The chatbot has its own conversation history. Parakh does not send a hidden reasoning transcript, generated side answer or unrelated saved choices. Inferred effects are estimates. A new answer can still make mistakes. You can review it again.
- Local code recalculates some simple arithmetic, calendar weekdays and clearly labeled English study timetables. The service has a small collection of dated source notes from NIDDK, Investor.gov and the React Native documentation. The linked pages support specific background facts. There is no general live web search. The report requests independent verification for outstanding claims. Treat them as unresolved.
- Timeouts, invalid output, quota limits and service errors trigger a labeled local fallback. You can use the same prompt controls in this mode.
- **Use the classic editor** in Settings restores the earlier editable list, confidence labels, quoted evidence, local export and optional Wikipedia search for ordinary completed pairs. Classic corrections confirm every retained row. [Classic editor](docs/review.png) · [Correction example](docs/correction.png) · [Claims](docs/claims.png). Prospective or supplemental reviews always use the new flow.
- Input limits are 8,000 UTF-16 units for a question, 32,000 for a reply and 8,000 for extra context. Longer detected messages keep the beginning and end. Paste an omitted section separately if it matters. Unloaded history, images, embedded widgets and site updates can affect detection. If the button is missing, refresh the chat, check Chrome site access, then try the toolbar or paste option.

## Privacy and limits

- Page detection and highlighting run locally on the three supported sites. Only a requested online review sends data for processing. Online requests send selected text, optional context, calculator results and clarification choices to Parakh’s service and Google Gemini. These texts may contain sensitive information. They exclude browser identifiers, page URLs, unrelated sidebar content and classic saved facts. Google's data policies apply. Automatic fallback may occur after the request has left the device.
- The service stores aggregate usage counters and a daily per-address hash where available. It does not persist chat text. Limits are 6 provider attempts per minute and 100 per UTC day across users, plus 20 per day per network address where available. The current prompt flow makes no automatic retries. Classic and older clients may use an additional attempt for a retry. Google limits also apply.
- Current reviews and their reports use Chrome session storage. Parakh reuses up to 16 recent clarification choices per conversation for 30 days. Temporary chats use session storage. Older preferences can become stale. Include changed requirements explicitly in your next request or use **Settings → Clear memory** to remove choices, classic facts, dismissals and current reviews.
- Inserting or sending a prompt makes it available to the original chat site. Parakh records your clarification choices when you insert or send. Copying alone does not update memory. In classic mode a Wikipedia search sends only the terms you choose. Review them before searching.
- Manifest V3 permissions are storage, sidePanel and activeTab, with host permissions limited to chatgpt.com, claude.ai and gemini.google.com. The manifest key is public and fixes the extension identity. The private Gemini credential stays in the deployed service.

## Developer notes

The worker in `worker.js` routes messages and maintains conversation state. The controller in `lib/review.js` uses `lib/quick.js` or calls `/api/clarify`. The panel and trusted service worker independently build the same prompt with `lib/chat-prompt.js`. The worker compares the preview with the text it will insert before contacting the tab. The section 14 report is created by `lib/verification.js` and held in `chrome.storage.session` under the active tab's review record. `lib/local-verify.js`, `lib/checks.js` and `lib/timetable.js` implement local checks. `panel/clarify.js` renders the filtered result. The manifest, site adapters and `content/` handle turn selection and draft insertion. The hosted service source is a separate developer download.

To add an adapter, copy a file in `adapters/`, implement question and answer extraction, completion detection, conversation IDs, input selection and send handling. Add the hostname to `lib/state.js` and the exact HTTPS match to both the manifest host permissions and content scripts. Load `content/site.js` before the adapter and `content/main.js` after it. Extend the site allowlist tests and include streaming, navigation, stale answers and draft protection.

Run the offline suites from the extension folder with Node.js 24.

```sh
npm test
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

Set CHROMIUM_PATH to use an existing compatible Chrome for Testing executable. Browser tests use temporary profiles, simulated chats and mocked review responses. The guide images use synthetic prompts and replayed service responses. They do not depict a signed-in account.
