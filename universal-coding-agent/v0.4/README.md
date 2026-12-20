# Universal Coding Agent — v0.4 development checkpoint

Native Android client, lightweight Tauri Linux desktop client, a VS Code extension, and a shared Python FastAPI coding-agent backend. Original UI and API architecture. Gemini authored frontend; DeepSeek authored backend; ChatGPT integrated and tested.

## Start backend (Linux or Termux)
Use a **disposable** workspace, not your home directory or production files. Python 3.10+ is required. On Termux, install Python and required build tools from the official Termux package registry; dependency builds may vary by device.

```sh
cd backend
python -m pip install -e .
mkdir -p "$HOME/uca-projects"
python -m uca_backend.launcher init --workspace "$HOME/uca-projects"
# Set UCA_MODEL_BASE_URL, UCA_MODEL_API_KEY, UCA_MODEL_ID securely in your environment.
python -m uca_backend.launcher run
```

The service is loopback-only by default (127.0.0.1:8765). Get the generated access token from the private config file locally (never share it). Model API key and backend access token are different. A real provider requires an OpenAI-compatible chat-completions API; separate provider usage costs may apply. The agent uses limited tool iterations and does not train model weights.

For remote Linux on your own computer, use an authenticated SSH tunnel: `ssh -N -L 8765:127.0.0.1:8765 user@your-linux-host`. Do not publicly expose the backend. For mobile remote control use a vetted encrypted connection or HTTPS endpoint configured by the operator.

## Android
Open `android-app` in Android Studio with SDK 34, JDK 17 and Gradle 8.7. Run `gradle testDebugUnitTest assembleDebug`. Enter the backend base URL and access token and register an allowed project. Termux mode uses the same-phone loopback backend; start it manually first.

## Linux GUI
Install Node.js, Rust and platform Tauri build requirements. `cd desktop-app && npm install && npm run tauri -- dev`. Build using `npm run tauri -- build --bundles deb`. Backend token remains in memory.

## VS Code
`cd vscode-extension && npm install && npm run compile`. Open that directory in VS Code and run the extension development host (F5 with an Extension Host launch configuration). Configure the API using the command palette, then run tasks and review approvals.

## Static preview
Serve a dedicated static output directory on loopback: `cd backend && python -m uca_backend.preview --project-root /absolute/path/to/static-output --port 8766`. Open the displayed URL in a browser. This is not a general app host or a production server; enable only for trusted local assets. For dynamic apps approve a configured build/test command and run the app using the appropriate development server.

## Test and safety
`cd backend && python -m unittest discover -s tests -p 'be0*_smoke.py' -v`

All model calls in automated tests use mocks, not live credentials. Commands are disabled unless exact argv is configured; each execution needs approval. Commands are NOT OS-isolated; use a dedicated user/container or disposable environment. File safeguards and stale hashes reduce risk but do not guarantee race-free isolation. Explicit project memory is transmitted as untrusted context to the configured provider. Do not store credentials in memory or project files. No arbitrary shell, automatic GitHub deployment, or automatic model retraining.

CI is configured to compile the Android APK, Linux package, VS Code extension and backend tests; check GitHub Actions for actual results. Source checkpoint is not a verified production release.

### Termux provider on port 5173
In Settings, select Termux runner (8765). A model proxy listening on port 5173 is not the UCA runner. Use the proxy's OpenAI-compatible base URL (typically http://127.0.0.1:5173/v1) and actual model ID; Test Direct checks its /models endpoint without the runner. Some providers omit /models; use Test via Runner after configuring it to check actual generation. Start the separate UCA backend as described above, enter its own access token and verify Health + Auth, then configure the provider. Model API keys are separate from runner tokens. Preview requires a running preview server.
