# M6 verification

Implementation: separate native Ollama adapter and downloadable laptop companion, using the same React UI, local history and safe Markdown. Host gateway remains unchanged. Offline assets are bundled; Node/Ollama/model prerequisites must be downloaded separately.

- Automated suite: 75 tests pass, including M3–M5 regressions.
- M6 coverage: exact installed local model routing, cloud model exclusion, NDJSON/UTF-8 normalization, terminal metrics, partial preservation, malformed events, disconnect, cancellation of body and request, timeout mapping, memory errors, duplicate prevention, cross-origin denial, denied cloud-gateway route, CSP, locally served bundled HTML, and local provenance import/export.
- TypeScript check passes. Local production bundle built successfully.
- Hosted preview browser check: Settings → Local runtime reachable, download link and prerequisite/phone/privacy guidance displayed.
- Real offline model generation: NOT TESTED. The execution environment has no Ollama binary or installed model. No claim that an end-to-end offline conversation passed.
- Process-level network capture: NOT TESTED. Source and route tests verify only loopback runtime URLs and same-origin UI requests; CSP restricts app connections. These are not proof about runtime/OS background traffic.
- Hardware observed in build container: Linux, AMD EPYC 9V74 80-Core Processor reported by OS, 9 logical CPUs exposed, 10,451,402,752 bytes host RAM. This is not the user's Ryzen 3 laptop.
- Actual runtime probe: unavailable; connection attempt failed after approximately 8.42 ms. This is failure latency, not inference latency or tokens/second. No model benchmark result exists.
- Laptop benchmark: NOT TESTED. Bundled benchmark.mjs records measured values when a real installed model is available. No memory-fit guarantee.

Release acceptance remains pending the setup guide's fresh-load/new-conversation test with external networking disabled and a real local model, followed by traffic verification and benchmark on target hardware.
