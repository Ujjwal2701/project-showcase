# M7 capability controls

Implemented scope: PNG/JPEG/WebP images for explicitly configured OpenAI or OpenRouter vision models, plus UTF-8 TXT/MD/CSV/JSON file extraction for text models. Image capabilities and OpenAI reasoning effort must be enabled for the exact model in provider settings. Unsupported providers never silently discard image input. PDF, Office, audio/video files and archives are rejected with conversion guidance.

Files have local preparation progress, previews, cancellation and removal. Limits: four prepared attachments; two images, 2 MB each and 3 MB total; image dimensions at most 8192 × 8192; text files at most 64 KB and 20,000 decoded characters each. Gateway independently validates image type signatures, base64 shape, counts and payload limits. No provider URL fetches arbitrary image URLs. Upload progress is browser-to-gateway bytes, not confirmation of provider processing. Error/cancel paths keep draft and prepared attachments. Pending attachments are tab-only and do not survive reload; submitted content and images persist in local conversation history and exports.

Think maps to an explicitly configured low/medium/high OpenAI reasoning_effort; unsupported models remain disabled. Hidden reasoning fields are not surfaced. Search maps to OpenRouter's real web plugin with Exa and up to three results, using the selected profile's server-side credential. It explicitly disables that plugin when Search is off, though provider-native search models/account routing may have independent behavior. Search costs and cloud processing are disclosed before enabling it. Provider url_citation annotations become safe source links; no source links returned is labeled unverified rather than fabricated.

Voice input uses the real browser SpeechRecognition API only where present, with explicit confirmation and getUserMedia permission; it may use the browser vendor's cloud service. Transcript enters the draft for review, never auto-sends. Permission denial, unavailable service and no-speech produce actionable messages. Stop cancels recognition and playback; pending permission results are discarded after cancellation. Input has a 60-second limit. Speech output uses only localService voices through SpeechSynthesis, never a remote voice fallback. Browser and installed-voice support varies.

Offline state disables hosted Send, Search, Think and cloud speech. The local companion still supports text attachments and locally installed output voices but rejects images/reasoning/search. Cloud disclosures, capability explanations and file-processing status are visible in the composer. No feature claims an uploaded file was read solely because transfer finished.

## Checks

- 86 automated tests pass, including prior milestones.
- New tests cover exact image/text/reasoning payloads; unsupported/stale capabilities; search plugin on/off; citation sanitization; hidden-reasoning exclusion; file signatures/sizes/types/UTF-8; content persistence; explicit microphone permission and denial; offline speech gating; real XHR transport upload events; errors, abort and partial-response preservation.
- TypeScript passes. Hosted/local production builds required for release.
- Live provider vision/reasoning/search: NOT TESTED without configured credentials. Real microphone service/device: NOT TESTED. Simulations do not prove live provider compatibility or voice availability.
- M6 real network-disabled inference, traffic capture and laptop benchmarking are still NOT TESTED because no Ollama binary or model is installed in the environment. No fabricated benchmark or completion claim.

## Official references checked 4 December 2026

- https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create
- https://openrouter.ai/docs/guides/features/plugins/web-search
- https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition
- https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis
