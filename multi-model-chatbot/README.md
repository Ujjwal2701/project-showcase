# Multi Model Chatbot — M8 release candidate

A portfolio snapshot of the deployed M8 web release. The hosted account, deployment credentials, and private deployment configuration are not included. Live provider calls and offline inference have not been independently verified.

## Setup

Use Node.js 22.13 or newer, `npm ci`, `npm run check`, `npm test`, then `npm run build`. `npm run dev` starts development; `npm start` serves the built Worker locally. `npm run build:local` creates `public/local-companion.zip`. Tests rebuild that ZIP first. Sites hosting requires a new Sites project, its own `.openai/hosting.json`, a D1 binding named DB and the committed Drizzle migrations. Do not expose a standalone Worker that trusts arbitrary client identity headers.

## Authentication and credentials

Sites owns ChatGPT authentication. The hosted gateway must remove forged identity headers and supply trusted `oai-authenticated-user-id`. Profile reads/writes, tests, generation and cancellation enforce that user ID. Local development has no hosted identity; protected APIs return 401. A successful profile-list response shows Signed in; anonymous users get a normal top-level sign-in anchor returning to AI providers. Sign-in is identity, not an OpenAI API subscription or a provider API key. Do not implement a custom OAuth callback or fetch the sign-in route.

Configure `PROVIDER_VAULT_KEY` as a server secret: a cryptographically random 32-byte value encoded as base64. `.env.example` contains placeholders only. Never put it or provider keys in VITE_/NEXT_PUBLIC_ variables. Credentials entered in Settings are sent over HTTPS, AES-GCM encrypted with random IVs and owner/profile binding, and are never returned. Replace/remove a credential in Edit provider. Endpoint changes require replacing/removing it. Keep the encryption key stable; rotation requires a separate re-encryption and recovery procedure. A source rollback does not restore a deleted key. No request bodies or raw provider errors should be logged.

## Providers and multiple models

Settings → AI providers → Add provider. Enter a name, select the provider, add its exact default model ID, optionally list additional model IDs one per line (30 total), and enter its API key. One encrypted credential is shared by that provider's saved models. Select the model in the chat header. Existing single-model profiles remain valid without migration. Additional models default to conservative optional parameters. To configure another model, make it default, explicitly set its capabilities, and retain the old model in Additional models. Revision checks reject stale requests. Removed model IDs cannot be submitted. Provenance records the exact model selected for each response.

The catalog test checks the default model only; it does not prove successful generation. Nine provider protocols have mock coverage; live tests must be recorded separately. Consult [provider matrix](docs/PROVIDER-MATRIX.md). Images are supported only for enabled OpenAI/OpenRouter vision profiles; Think only for configured OpenAI reasoning; Search only for configured OpenRouter Exa web search. Search charges and cloud speech processing require explicit prompts. Voice depends on actual browser APIs and installed local output voices.

## Custom endpoints

Use Add custom provider for the base URL, API key and model fields. The administrator must approve an exact HTTPS base in server-only `CUSTOM_PROVIDER_BASE_URLS` (JSON array; default `[]`). No wildcard/user-controlled expansion. Literal IPs, credentials in URLs, ports, percent/backslash tricks, query strings, fragments, reserved internal suffixes and redirects are rejected. Only trusted operator-controlled public domains may be approved. Domain allowlisting is not DNS/IP pinning: do not approve an attacker-controlled domain or one resolving to a private service. Arbitrary self-service custom domains remain unsupported until an egress boundary with private-address/rebinding protection is available. There is no localhost proxy through the hosted gateway. Manual model IDs work when discovery is unavailable.

## Chat, attachments and privacy

Send transmits the conversation and prepared attachment content to the selected provider. Changing provider alone sends nothing; the next send to a new destination requests confirmation. Stop aborts the browser transport and signals server cancellation. Failures retain partial output; retry is explicit and uses the saved model's current configuration. Unsupported image contexts are rejected rather than silently stripped. Images: PNG/JPEG/WebP, 2 MiB each, two images/3 MiB combined across request context. Text files: UTF-8 TXT/MD/CSV/JSON, 64 KiB and 20,000 characters per file, four attachments total. PDF/Office/audio parsing is unavailable. Pending attachments are tab-only. Progress measures transfer to the gateway, not provider comprehension. Markdown never executes raw HTML or loads remote images.

## Local runtime

See [local setup](docs/LOCAL-SETUP.md). Download Node, Ollama and a suitable local model online first. Extract the companion ZIP, run `node server.mjs` and open `http://127.0.0.1:3210` on the same laptop. Managed Ollama binds `127.0.0.1:11435` with cloud disabled. Hosted and local histories are separate browser origins. A phone's localhost cannot reach the laptop. No model-fit or performance promise is made; run the supplied benchmark on actual hardware. Real network-disabled inference and process traffic capture remain untested here.

## Backups and recovery

Conversations/drafts persist in IndexedDB schema 2, including version-1 migration. Browser profiles are shared storage, not encrypted or account-partitioned: use a separate browser profile on shared computers. Settings → Data controls exports/imports validated JSON; Export on a conversation creates a smaller backup. Export excludes provider configuration/keys, but includes any text you typed, attachment data and provenance. Never paste credentials into chat. Import adds new IDs without overwriting current history. Keep backups outside browser storage. Clearing site data deletes history. A storage error keeps the current session in memory; export before closing, free space, then retry. For a cross-tab conflict, export, close other app tabs, reload and import. Exports/imports have a 10 MiB limit; long image conversations can exceed it even individually. This remains a release limitation.

## Troubleshooting

- Sign-in: use the deployed Site, allow normal first-party sign-in navigation, and return to AI providers. Local preview cannot complete Sites authentication. An unavailable profile endpoint shows Retry, not a false signed-in state. New auth behavior still needs deployed-device verification after authorization.
- Invalid credential/permission: replace the key and confirm provider permissions; ChatGPT login does not supply it.
- Missing model: verify exact ID and add it to the provider. Catalog visibility can be incomplete.
- Disallowed endpoint: use the supported provider base or request operator approval; do not disable validation.
- Rate limit/timeout/disconnect: keep partial output and retry explicitly; a failed request may already incur usage.
- Invalid attachment: use a supported format/size; remove it or start a text-only chat.
- Offline: hosted send/search/cloud speech are disabled. Use the separately installed companion for local inference.
- Microphone denied: allow microphone permission in browser settings or type. Stop voice cancels input/playback.
- Local unavailable/memory: check Ollama executable/model directory, free RAM, and choose a smaller installed model. No cloud fallback.

Disabled settings (additional themes/languages/custom instructions/audio preferences) are labelled unavailable. Font size is session-only. Do not interpret disabled controls or mock tests as completed integrations.

Context & memory update: see [setup and limitations](docs/CONTEXT-MEMORY.md). Personalization now provides a context budget, editable local notes and file backups. Demo conversations have been removed. Groq GPT-OSS 20B/120B support real Think and Search controls.
