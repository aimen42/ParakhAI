# Parakh — Reverse Engineer AI Answers

**Find the assumption that changes the answer.**

Parakh is a Chrome extension for ChatGPT, Claude and Gemini. It compares a reply with your original request, flags consequential assumptions and turns your corrections into a follow-up prompt for the same chat.

[Installation](#install-from-source) · [Example analysis](extension/docs/example-report.json)

## One question can change the entire plan

Imagine asking for a shared shopping list app. The AI suggests React Native, push notifications and publishing to app stores. All three decisions depend on one assumption. **Does the app need to be installed on a phone?**

Choose **Web browser** in Parakh and send the follow-up. The original chatbot can now rethink navigation, sharing and deployment around a link anyone can open.

<p align="center"><img src="extension/docs/example.png" width="320" alt="Parakh identifies an assumed mobile platform"> <img src="extension/docs/revised.png" width="320" alt="Previewing a follow-up for a browser app"></p>

## How it works

1. **Trace the evidence.** Parakh links recommendations to quotes from the selected answer.
2. **Test the alternatives.** It estimates which missing details would materially change the outcome and groups related decisions into one question.
3. **Correct the premise.** Choose an option, write your own answer, skip a question or delegate a choice.
4. **Continue the conversation.** Preview the prompt, insert a draft or send it back to the original chat.

Reverse engineering here means reconstructing assumptions from visible text. Parakh has no access to private model reasoning. It can miss assumptions and does not certify factual accuracy.

## Install from source

In desktop Chrome 116 or newer, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the `extension/` folder containing `manifest.json`. Keep Developer mode on and refresh any open chat tabs. Click **Parakh** below a finished answer.

## Project structure

| Directory | Contents |
| --- | --- |
| [extension](extension/README.md) | Manifest V3 extension, site adapters, side panel, local checks and tests |
| [website](website/) | Static download page, interactive example, installation guide and release ZIP |
| [service](service/README.md) | Gemini review worker, response validation, D1 usage limits and tests |

## Development

Use Node.js 24. Run these commands from the repository root.

```sh
npm --prefix extension test
npm --prefix service test
npm --prefix service run build
```

To preview the website with Python 3, run `python -m http.server 3000 --directory website` and visit http://localhost:3000. When updating the release ZIP, update the filename, version and SHA-256 check in the website.

## Privacy and configuration

Online checks share the selected messages, added context and recent choices from that conversation with the Parakh service and Google Gemini. Users can enable **Local review only** before analysis. Local checks cover a limited set of English patterns.

The hosted service supplies Gemini access subject to shared limits. For your own deployment, replace the placeholder project ID in `service/.openai/hosting.json`, configure the D1 database and set `GEMINI_API_KEY` as a server-side secret. Update the endpoint in `extension/lib/settings.js` and check the allowed extension origin. Keep credentials out of Git.


## Firebase Hosting

Run these commands from the repository root with the Firebase CLI installed. Replace YOUR_PROJECT_ID with your Firebase project ID.

```sh
firebase login
firebase deploy --only hosting --project YOUR_PROJECT_ID
```

Firebase Hosting serves only the website and its extension ZIP. The Gemini review API runs separately. Keep its secret on the server.
