# Privacy

- **Local.** The memory database, logs, models and settings stay on your computer. Nothing is sent to us.
- **What leaves your computer:** (1) cleaned, masked text, sent to the extraction model you configured, or nowhere if that's a local model; (2) the recalled notes, which become part of the prompt your coding agent sends to its own AI provider; (3) during setup, downloads of the engine's packages and its two search models.
- **No request log.** Hindsight normally keeps a copy of every text it sends to the model for a day, even after the memory is deleted. Pavii Memory turns that off.
- **What forgetting removes.** `forget` deletes the session's documents and facts from the store; in our test none were left in the store or the request log, and none in Pavii Memory's logs. The database files themselves can still hold the deleted text until the database reuses that space (in our test it was still in 5 database and write-ahead-log files after stopping). To remove every trace, run `forget project --yes` and delete the data folder (see [Uninstall](../README.md#uninstall)). Pavii Memory makes no backups.
- **Masking has limits.** It catches known key, token and password formats but not a secret with no recognisable shape. In our test, 3 such values got through (see [results](results.md)). Don't paste secrets into agent sessions.
- **Logs** record only counts, sizes and errors, never the saved text.
