# Commands and settings

## Commands

```
node ~/pavii-memory/src/cli.mjs status                 server, bank, memory count, tokens used today, unsaved closed sessions
node ~/pavii-memory/src/cli.mjs status --json          one JSON line: name, version, server, api, bank, memories, stats, tokensToday, dailyTokens, paused
node ~/pavii-memory/src/cli.mjs pause | resume         stop or restart saving and recall (see below)
node ~/pavii-memory/src/cli.mjs projects --json        every project's bank, note count and last write
node ~/pavii-memory/src/cli.mjs forget session <id>    delete one session's memories
node ~/pavii-memory/src/cli.mjs forget project --yes   delete this project's memory bank
node ~/pavii-memory/src/cli.mjs start | stop           start or stop the engine by hand
```

In `status`, unsaved closed sessions are those with no transcript change for 15 minutes whose transcript has lines not read yet.

Nothing said while memory is paused is ever saved. To ensure that, `resume` also drops the turns from before the pause that were not saved yet, and each running session is saved from where it is when its next hook runs.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PAVII_MEMORY_HOME` | your OS's app-data folder + `/pavii-memory` | data, logs, models, session state |
| `PAVII_MEMORY_API` | `http://127.0.0.1:9077` | the engine's address |
| `PAVII_MEMORY_BANK` | `pavii-memory::<project folder name>` | memory bank name |
| `PAVII_MEMORY_BATCH` | `10` | prompts per save |
| `PAVII_MEMORY_IDLE_MIN` | `30` | save a smaller batch after this many idle minutes |
| `PAVII_MEMORY_DAILY_TOKENS` | `150000` | daily token limit for saving |
| `PAVII_MEMORY_RECALL_K` | `5` | facts added per prompt |
| `PAVII_MEMORY_RECALL_TOKENS` | `600` | recall size limit |
| `PAVII_MEMORY_IDLE_STOP_MIN` | `60` | stop the engine after this many idle minutes (`0` = never) |
