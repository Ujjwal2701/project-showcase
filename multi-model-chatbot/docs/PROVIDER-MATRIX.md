# M4 provider matrix — 1 December 2026

Supported means the stated streaming **text** protocol is implemented. It does not certify every model, reasoning mode, region, account, API version or custom server. Tests use mocked HTTP/SSE fixtures derived from the official documentation; these are not live compatibility tests. The production profiles table was inspected and was empty; no live credential was available.

| Provider | Implemented protocol | Support | Routing / translation / streaming / cancel / error tests | Passed live | Failed live | Live status |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI | Chat Completions | Supported | Pass | None | None recorded | Not tested |
| Gemini | Native streamGenerateContent | Supported | Pass | None | None recorded | Not tested |
| Anthropic Claude | Native Messages; version 2026-10-21 | Supported | Pass | None | None recorded | Not tested |
| OpenRouter | Chat Completions | Supported | Pass | None | None recorded | Not tested |
| NVIDIA NIM | Hosted Chat Completions | Supported | Pass | None | None recorded | Not tested |
| Groq | Chat Completions | Supported | Pass | None | None recorded | Not tested |
| DeepSeek | Chat Completions | Supported for text output | Pass | None | None recorded | Not tested |
| Together AI | Chat Completions | Supported | Pass | None | None recorded | Not tested |
| Custom OpenAI-compatible | Chat Completions contract | Conditional on server approval and protocol fit | Pass against a mock endpoint | None | None recorded | Not tested against a real endpoint |

## Model capabilities and limits

Each profile stores capabilities bound to its exact model ID: text, streaming, temperature, top P and output-limit field. Optional parameters default off and are omitted on the server. Changing a model resets optional settings. Manual capability declarations are explicitly labelled; catalog membership is not evidence of parameter support. Claude requires max_tokens and never receives both sampling controls. OpenAI and Groq use max_completion_tokens when enabled; Gemini translates to generationConfig/maxOutputTokens. Other compatible providers use max_tokens when enabled. Unsupported image/audio/tool/reasoning controls remain unavailable. Provider-model limits may be lower than the app's input range; model-specific generation remains unverified until tested.

Gemini maps assistant to model roles and normalizes text parts, excluding thought parts. A terminal finish reason is required. Claude translates content blocks and requires message_stop after its terminal delta; thinking and signature deltas are not displayed as answers. Compatible streams require finish_reason and [DONE]. Mid-stream errors remain failures and retain partial output. HTTP and typed stream errors are redacted. Stop aborts the underlying request for all protocols.

Manual IDs are always available. Catalog checks can be incomplete, unavailable or paginated; absence from the first page is not presented as proof that a model is missing. Custom discovery is explicitly unavailable. No fallback provider is chosen silently.

## Custom endpoints

The server operator must review and list exact HTTPS bases in CUSTOM_PROVIDER_BASE_URLS (JSON array). This configuration is never accepted from browser requests. No custom bases are approved in this deployment. Credentials are bound to profiles, redirects are refused, local/IP endpoints are blocked, and URL userinfo/query/fragment/percent escapes are rejected. Approve only services under trusted control with public DNS; do not approve a host that can resolve to internal infrastructure. Self-hosted offline/local runtime support remains M6.

## Provenance and context transfer

Each new user/assistant message records the requested provider, profile ID/name, revision, endpoint and exact requested model. Editing a profile does not rewrite older message snapshots. The model shown is the requested ID, not a claim about an aggregator's internal backend selection. Selecting a profile does not send content. The next Send sends the conversation context to it; switching provider or endpoint prompts for confirmation. Failed/cancelled output is kept visibly but excluded from future context. History remains session-only (M5 deferred).

## Official documentation checked

- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create): stream schema and max_completion_tokens.
- [Gemini content API](https://aistudio.google.com/api-reference/generate-content) and [API keys](https://aistudio.google.com/docs/api-key): native contents, streaming and authentication.
- [Claude Messages](https://platform.claude.com/docs/en/api/messages/create) and [streaming](https://platform.claude.com/docs/en/build-with-claude/streaming): version/auth headers, content blocks and terminal event.
- [OpenRouter streaming](https://openrouter.ai/docs/api_reference/streaming): comments, errors inside successful HTTP streams, cancellation.
- [NVIDIA hosted LLM APIs](https://docs.api.nvidia.com/nim/reference/llm-apis) and [NIM quickstart](https://docs.nvidia.com/nim/large-language-models/get-started/quickstart): hosted base, chat path and streaming.
- [Groq compatibility](https://console.groq.com/docs/openai) and [text generation](https://console.groq.com/docs/text-chat): supported subset and stream shape.
- [DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/): SSE termination and mode-dependent sampling support.
- [Together compatibility](https://docs.together.ai/docs/inference/openai-compatibility) and [chat](https://docs.together.ai/docs/inference/chat/overview): current api.together.ai base and compatible protocol. Existing api.together.xyz profiles remain supported without silently redirecting credentials.
- Custom servers have no single official protocol guarantee. The OpenAI contract is the reference; endpoint-specific live testing is required.

## Validation evidence

56 automated tests pass across M3 regressions and the M4 provider matrix. TypeScript passes. Browser review verified all provider choices, manual model entry, conservative disabled parameters, Claude's required output limit and mutually exclusive sampling controls. Live generation is not tested for any provider. No M5+ features were added.
