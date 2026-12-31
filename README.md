<div align="center">

# Pavii Memory

**Your coding agent forgets everything when a session ends. Pavii Memory remembers it.**

Decisions, conventions, file locations and past fixes come back in the next session, by themselves.<br>
It runs on your own computer, and masks secrets before anything is saved.

[How it works](#how-it-works) · [Quick start](#quick-start) · [Commands](docs/reference.md) · [Privacy](docs/privacy.md) · [Results](docs/results.md)

![Version 0.1.1](https://img.shields.io/badge/version-0.1.1-2f6feb) ![Licence Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-2f6feb) ![Node.js 20+](https://img.shields.io/badge/node-20%2B-2f6feb)

</div>

## What you get

| | |
|---|---|
| **Memory between sessions** | Ask on Friday about a decision from Monday, and your agent gets the matching notes |
| **Small prompts** | At most 5 notes, about 600 tokens, are added to a prompt |
| **On your computer** | The memory database stays with you. Nothing is sent to us |
| **Secrets masked** | Known key, token and password formats become `[MASKED]` before saving |
| **A spending limit** | Saving stops at a daily token limit that you set |
| **You stay in control** | Pause it, or forget a session or a whole project, with one command |

> **Version 0.1.1 is an early release.** It works with Claude Code's hooks. Its tests pass on Windows and macOS; Linux should work but is untested.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.svg">
  <img alt="How Pavii Memory works: new session turns are saved, filtered and masked on your PC; your chosen AI model extracts facts; the Hindsight engine stores and searches them on your PC; the best few are added to the next prompt; and your commands can forget a session or a project." src="docs/how-it-works.svg">
</picture>

1. **Save.** The newest turns of a session are read every 10 prompts, when you've been idle, or when the session ends.
2. **Mask.** Tool output and noise are dropped, and secrets are replaced.
3. **Extract.** The AI model you choose, in the cloud or on your computer, turns the text into short facts.
4. **Store.** The facts go into a local database, separate for each project.
5. **Recall.** Each new prompt gets the best-matching facts, dated and marked as a record of the past.
6. **Forget.** One command deletes a session or a project.

The storing and searching is done by [Hindsight](https://github.com/hindsightai/hindsight), an open source memory engine that runs unmodified next to Pavii Memory. Every step in detail: [How it works](docs/how-it-works.md).

## Quick start

You need Node.js 20 or newer, Python 3.11 or 3.12, and an AI model for extraction (your own API key or a local model such as one served by Ollama).

### 1. Install the Hindsight engine

Put it in its own virtual environment:

```sh
python -m venv ~/.pavii-memory-engine
~/.pavii-memory-engine/bin/pip install "hindsight-api-slim[local-onnx,embedded-db]==1.3.2"
```

On Windows the executable is `%USERPROFILE%\.pavii-memory-engine\Scripts\hindsight-api.exe`. This downloads Hindsight and its Python packages from PyPI (about 1.2 GB once installed). On first start Hindsight downloads two small search models (about 200 MB, see [docs/dependencies.md](docs/dependencies.md)). After setup, the only downloads are the ones you run yourself.

### 2. Get Pavii Memory

```sh
git clone https://github.com/pavii-tech/pavii-memory ~/pavii-memory
```

### 3. Set these environment variables

Add them to your shell profile:

```sh
export PAVII_MEMORY_SERVER_CMD="$HOME/.pavii-memory-engine/bin/hindsight-api"   # path to the engine
export HINDSIGHT_API_LLM_PROVIDER=openai        # your extraction model: openai, anthropic, gemini, groq, ollama, lmstudio, ...
export HINDSIGHT_API_LLM_MODEL=your-model-name
export HINDSIGHT_API_LLM_API_KEY=...            # your own key; not needed for a local model
```

Pavii Memory reads the key from your environment and never stores or logs it.

### 4. Add the hooks

Add them to Claude Code's settings (`~/.claude/settings.json` for all projects, or `.claude/settings.json` in one project):

```json
{
  "hooks": {
    "SessionStart":     [{ "hooks": [{ "type": "command", "command": "node ~/pavii-memory/src/hook.mjs sessionstart", "timeout": 30 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node ~/pavii-memory/src/hook.mjs prompt", "timeout": 30 }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "node ~/pavii-memory/src/hook.mjs stop", "timeout": 30 }] }],
    "SessionEnd":       [{ "hooks": [{ "type": "command", "command": "node ~/pavii-memory/src/hook.mjs sessionend", "timeout": 30 }] }]
  }
}
```

The engine starts on its own when a session starts and stops after 60 minutes without activity. On Windows and Linux it doesn't start with less than 1.5 GB of free memory.

## Everyday commands

```sh
node ~/pavii-memory/src/cli.mjs status                 # is it running, how many notes, tokens used today
node ~/pavii-memory/src/cli.mjs pause                  # stop saving and recall
node ~/pavii-memory/src/cli.mjs resume                 # start again
node ~/pavii-memory/src/cli.mjs forget session <id>    # delete one session's notes
node ~/pavii-memory/src/cli.mjs forget project --yes   # delete this project's notes
```

Nothing said while memory is paused is ever saved. All commands and settings: [reference](docs/reference.md).

## Measured results

Small tests on one Windows PC with made-up data. They show the direction, not settled quality.

| Same 455 stored facts, 30 questions | Right fact found | Tokens added per prompt | Search time |
|---|---|---|---|
| Plain Hindsight, default settings | **22** | 4,004 | 2.95 s |
| Pavii Memory | 21 | **195** | **1.68 s** |

One hit fewer, about 20 times fewer tokens. In a made-up session with 18 fake secrets, 15 were masked; the 3 that got through had no recognisable shape. While it runs, the engine uses about 1.1 GB of memory, and it stops by itself when idle. The full method, more tests and the weak spots: [results](docs/results.md).

## Privacy in short

- The database, logs and settings stay on your computer.
- Masked text goes to the AI model you configured, and nowhere if that model is local.
- Recalled notes are part of your prompt, so they go to your agent's own AI provider.
- Masking can't catch a secret without a recognisable shape. Don't paste secrets into agent sessions.

What exactly leaves your computer, and what forgetting removes: [privacy](docs/privacy.md).

## Uninstall

1. Remove the four hook entries from Claude Code's settings.
2. Run `node ~/pavii-memory/src/cli.mjs stop`.
3. Delete the Pavii Memory folder (`~/pavii-memory`), the engine (`~/.pavii-memory-engine`), and the data folder: `%LOCALAPPDATA%\pavii-memory` on Windows, `~/Library/Application Support/pavii-memory` on macOS, `~/.local/share/pavii-memory` on Linux. That removes every stored memory, log and downloaded model.


## Development

`npm test` runs the test suite with Node's built-in test runner; there are no dependencies to install. The tests use stand-in servers only and never contact a real memory server. Set `PAVII_MEMORY_TEST_SCRATCH` to choose where their temporary files go (default: your system's temp folder).

## Credits and licence

Pavii Memory is licensed under the [Apache License 2.0](LICENSE). It uses Hindsight (MIT, © 2025 Vectorize AI, Inc.) as its engine; see [NOTICE](NOTICE) and [docs/dependencies.md](docs/dependencies.md).
