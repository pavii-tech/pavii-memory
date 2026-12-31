# Results

All results are from 2026-12-25, measured by us on one Windows PC. The engine was Hindsight 1.3.2 with local search models (bge-base and a MiniLM reranker). Extraction used Claude Haiku 5.5. The data is made up: a fictional developer's conversations about a fictional project, in which some facts change over time. **These are small tests.** They show the direction, not settled quality.

## Recall: Pavii Memory's settings vs plain Hindsight's, same stored memories

The same memory bank (455 facts from 9 of the 16 weekly documents of our 1,000-memory set; we stopped early to stay within our token budget), searched with each system's recall settings. Plain Hindsight used its default recall (budget "mid", up to 4,096 tokens); Pavii Memory used 5 facts and 600 tokens at most. A question counts as a hit if the right fact appears in what memory returns. The 6 "latest decision after a change" questions are left out: in all 6 the newest value was in the 7 documents we didn't store, so they couldn't be answered. (Counted naively, both systems "found" 2 of them, but on checking, both matches were older text that happened to fit the pattern.) Some other answers were also in the unstored documents, so neither side can reach 30.

| Settings | Hits (30 questions) | Tokens added to the prompt (median) | Search time (median) |
|---|---|---|---|
| Plain Hindsight | **22** | 4,004 | 2.95 s |
| Pavii Memory | 21 | **195** | **1.68 s** |

Pavii Memory's settings missed one more question (a multi-step one). In return they added about 20 times fewer tokens to each prompt and searched faster.

## Secrets and noise: one made-up 40-prompt coding session

The session had tool output after every prompt and 18 fake secrets: 15 in common formats (private key, sk-/GitHub/Slack/AWS/Google/PostHog keys, JWT, bearer token, `password=` and similar) and 3 with no recognisable shape. This test used a stand-in server and no model.

| | Secrets that reached the server | Text sent |
|---|---|---|
| Sending the session as-is | 18 of 18 | 47,705 characters |
| Pavii Memory | **3 of 18** (only the 3 with no known shape) | **9,007 characters** (−81%, no tool output) |

We didn't measure the token cost of this session through a real model. The text sent is a stand-in for it.

## Earlier pipeline check: plain Hindsight

| Date | Extraction model | Data | Hits | Notes |
|---|---|---|---|---|
| 2026-12-25 | Claude Haiku 5.5 | 7 documents (10 facts), 9 questions × 3 runs | 27 / 27 | 40.0k input / 1.6k output tokens to store |
| 2026-12-18 | DeepSeek v4.1 Flash | same | 27 / 27 | |

This set is too small to show quality. It only checks that the pipeline works.

## Where it falls short

- **Memory use:** plain Hindsight with these local models used 1.09 GB of RAM (server 837 MB + database 249 MB). Pavii Memory stops the engine when idle, but while it runs the cost is the same.
- **Storing is expensive in output tokens:** storing 9 dense documents (about 35,000 characters) took about 123k input and 106k output tokens on Haiku 5.5. That's why the daily limit exists.
- **One fewer hit** than plain Hindsight's larger recall in the test above.
- **Recalling the latest decision after a change is untested.** It matters most in daily use, but in our partial run none of the 6 changes had its newest value stored, so this test measured nothing. It's the first thing the next test run covers.
- **Not yet measured:** the full 1,000- and 3,000-memory sets, macOS and Linux, and a local extraction model. A daily comparison on a free model is planned (see [docs/testing.md](testing.md)). Its first batch failed because the free model was busy, so nothing is scheduled yet.
