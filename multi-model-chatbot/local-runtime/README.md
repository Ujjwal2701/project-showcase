# M6 laptop companion

This ZIP includes all UI scripts, styles, icons and the dependency-free Node companion. It does not include Node, Ollama or model weights. Install prerequisites and download a model while online. After setup, the companion does not need this hosted Site, a CDN, npm, sign-in, API keys or search. It uses the same chat UI, safe Markdown and IndexedDB history.

## Setup on your laptop

1. Install Node.js 22 or later and Ollama from their official distributions. Ensure `node --version` and `ollama --version` work in a terminal. Review model licenses and disk requirements before downloading any model.
2. Download an appropriate LOCAL model using `ollama pull MODEL_ID` while online. Replace MODEL_ID with your chosen model, not a cloud model. `ollama list` shows installed models. No model is automatically downloaded by the app.
3. Stop any normal Ollama service to free RAM if necessary. The companion starts its own Ollama process on **127.0.0.1:11435**, forcing `OLLAMA_NO_CLOUD=1`, one loaded model and one parallel request. It refuses to reuse an occupied runtime port. Your model directory must be readable by the account launching the companion. On Linux, a system Ollama installation may store models under `/usr/share/ollama/.ollama/models`, while your user uses `~/.ollama/models`. Set `OLLAMA_MODELS` to an accessible model directory before launch; do not copy credentials or widen file permissions indiscriminately.
4. Extract the ZIP. In the `multi-model-local` folder run `node server.mjs`. Open **http://127.0.0.1:3210** in a browser on that same laptop. Keep the terminal open; Ctrl+C stops the companion and its Ollama child.
5. Settings → Local runtime → Check runtime and refresh models. Choose an installed model from the header. Send a new message. Text generation is limited to 2048 context tokens and 512 generated tokens, with a 120-second deadline. Oversized context may be truncated by Ollama. Stop aborts the stream and upstream request; runtime memory may take time to release. Models unload after a completed request.

## Offline acceptance procedure

Download the ZIP, Node, Ollama and local model first. Then disable external networking (Wi-Fi/Ethernet), leaving loopback available. Start the companion, load the local URL fresh, create a new chat and ask a question. Confirm a complete response, Stop on another response, and reload to check persistence. DevTools Network should show only the local origin for UI, installed models and chat. There are no telemetry or search libraries, and CSP restricts connections to the same origin. For process-level verification, capture network traffic for the companion and Ollama; exclude loopback and verify no external requests. Blocking external network also prevents operating-system/runtime updater traffic, which this app cannot control. Do not confuse a mocked protocol test with real local inference.

## Benchmark without guessing

Run `node benchmark.mjs MODEL_ID` while the companion is running and external networking is disabled. It records actual OS/CPU, host RAM, wall time, first output latency, generated tokens and tokens/second from Ollama's reported eval duration. It never sends the benchmark to a cloud service. Save its JSON output locally. Host free RAM is not peak process RSS or available VRAM; use OS tools to measure those separately. The first run includes cold loading; run again to compare, noting that this app requests unload after each response.

Low-memory laptop performance has not been benchmarked. No model is promised to fit. Model weight size alone does not include runtime overhead, context/KV cache, browser or OS memory. If the runtime reports insufficient memory, close other apps or choose a smaller local model; no fallback occurs.

## Phone limitations and privacy

127.0.0.1 on a phone refers to the phone, not the laptop. Both companion and runtime bind loopback only; there is no LAN or tunnel option in M6. Phone-to-laptop use requires a separately scoped authenticated network design, not a public Ollama port. The hosted Site does not probe your laptop and never proxies laptop localhost.

Local history belongs to the local browser origin and is separate from hosted history. Use explicit JSON export/import to transfer it. Do not enter API keys into the local app. Imported conversation text is untrusted and should be reviewed before sending. Local storage is not an encrypted vault.

## Verification status

Real Ollama inference with external network disabled: **NOT TESTED** in the build environment (no Ollama binary or model installed). Laptop performance: **NOT TESTED**. Process-level packet capture proving no traffic: **NOT TESTED**. Automated protocol tests cover installed-model allowlisting, streaming, cancellation, timeout, errors and loopback routing; these are integration simulations, not a model benchmark.

## Official protocol documentation checked 2 December 2026

- https://docs.ollama.com/api/chat — native chat and timing metrics
- https://docs.ollama.com/api/tags — installed model discovery
- https://docs.ollama.com/api/streaming — NDJSON framing
- https://docs.ollama.com/faq — loopback default, cloud disable, memory and model directories

## M7 companion feature limits

The rebuilt companion accepts UTF-8 TXT, MD, CSV and JSON files as extracted user text. Image input, Think, Search and browser cloud speech input are disabled in this local build; the native runtime adapter rejects those unsupported combinations. Read aloud is available only if the browser exposes an on-device voice. No network-dependent feature is silently substituted. M6's real offline inference acceptance remains pending.
