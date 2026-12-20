# v0.4 integration status — 20 December 2026

- 56/56 backend standalone smoke tests passed locally; Python bytecode compile passed.
- Tests include actual subprocess command execution, failure and cancellation, stale-file protection, API auth, project memory, search, private launcher configuration, and actual loopback HTTP preview Host/HEAD checks.
- Gemini-authored Tauri desktop, Kotlin Android local Termux mode and VS Code integration source added; no local Rust, Android SDK, Gradle or TypeScript toolchain available. GitHub Actions is configured for separate builds. Compilation/device runtime status must be determined from CI and device tests.
- No real LLM key was provided; mocked provider tests only. Backend is not deployed.
- Project memory is manual text, not trained weights. Search bounded. Preview is static, loopback-only; dynamic app preview and advanced editor (syntax highlighting, multi-file diff/rollback) still require follow-up.
- Command execution is operator-allowlisted and explicitly approved, not a full operating-system sandbox. No secrets embedded; source uses example placeholders and fake test values.
- Existing project source remains untouched in the parent directory.
