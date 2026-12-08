# Universal Coding Agent · local review build

A Python and SQLite workbench for reviewing proposed edits to your projects. This build extends the recovered v0.2 prototype. The demo includes two real, disposable project folders with one prepared change each. All application code uses the Python standard library.

## Try the demo

On Linux with Python 3.10 or newer, extract the ZIP and run:

```sh
cd universal-coding-agent
python3 demo.py
```

Your browser opens the local dashboard. If it does not open automatically, use the printed address. The runner listens on 127.0.0.1 and chooses a free port. Press Ctrl+C to stop and discard the demo workspace. Start it again for a fresh copy.

1. Select **Trail Journal** and inspect `distance.py`. It currently multiplies by 1.60934.
2. Open **Change reviews → Review diff**. The proposal changes multiplication to division to convert kilometres into miles. Opening the diff leaves the file untouched.
3. Choose **Approve and apply**, then confirm. The dashboard reads the file again and displays its actual SHA-256 alongside the approved SHA-256. **Inspect file** opens the result.
4. Switch to **Reading List** and reject its proposed change. Reopen `reading.py` to inspect the original.
5. Under **Activity**, verify an applied change again or roll it back. A later edit causes a hash mismatch and blocks rollback.

## Open a project of your own

```sh
python3 dashboard.py --workspace "/absolute/path/to/your/project"
```

Repeat `--workspace` to register another project. Select one using the workspace menu. Edit a small UTF-8 file, enter a reason, and choose **Propose change**. New file paths are relative to that workspace. The dashboard and CLI store proposal history and rollback snapshots in `~/.local-coding-agent/proposals.sqlite3`. Use `--state /path/outside/all/workspaces/reviews.sqlite3` to choose a separate private state file. Manual task entries are checklist items.

## Boundaries and verification

The local runner accepts selected directories and rejects traversal, symlink components, hard-linked files, common secret paths, binary data and individual files larger than 128 KiB. Reads and replacements use directory descriptors. An approval compares the current file with the reviewed base revision. The browser shows a fresh hash comparison after apply. This verifies the saved bytes. Functional correctness of a project's proposed code requires separate review or testing.

The runner is intended for one trusted local OS account on a local Linux filesystem. Keep the selected directory and its ancestors in place while reviewing. Independent tools editing the same file should serialize their writes. Host, Origin and a per-run token protect the dashboard from cross-site requests. Local processes running under the same account share that account's access. File history includes the contents of reviewed files, so keep the SQLite file private. A recovered interrupted operation whose bytes match neither recorded revision appears as **needs inspection**.

## Run the checks

```sh
python3 -m unittest discover -s tests -v
```

The suite uses throwaway directories and loopback HTTP. It exercises approval, rejection, stale edits, revision hashes, symlink and traversal restrictions, rollback, project isolation, interrupted approvals and a local MCP stdio round trip.

## Client integration

`mcp_server.py --workspace …` is the inherited optional stdio entry point. A compatible client can list files, inspect a file, submit a proposal and check its status. Start it with Python and use the same workspace and private state file as the dashboard. The human reviews proposals in the dashboard or with the local CLI. A non-MCP Hub adapter, provider calls and an isolated cloud runner are future work. The application contains no model dependency, shell execution or deployment feature.

The optional browser check lives in `tests/browser_acceptance.py`. With Playwright and Chromium already installed in a development environment, run `python3 tests/browser_acceptance.py`. Set `CHROMIUM_BINARY` to use an existing Chrome or Chromium executable. The browser tooling is only used by this optional check.
