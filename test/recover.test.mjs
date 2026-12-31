// Recovery of closed sessions: `saver.mjs recover` and the session start that spawns it, isolated home, mock server.
// No real waits: the preload below cuts the 5 s wait to 5 ms, and counts waits, spawned and ended savers and
// transcript reads in files under the test's folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mockServer, run, tempDir, toolResult, user, waitFor, writeTranscript } from "./helpers.mjs";

const PRELOAD = String.raw`
const fs = require("fs"), path = require("path"), cp = require("child_process");
const [script, ...args] = process.argv.slice(1);
const is = (name) => path.basename(script || "") === name;
const append = fs.appendFileSync;
const note = (f, v) => append(path.join(process.env.FAKE_DIR, f), v + "\n");
if (is("hook.mjs")) {
  const spawn = cp.spawn;
  cp.spawn = (cmd, a, opts) => { note("spawned", a.slice(1).join(" ")); return spawn(cmd, a, opts); };
}
if (is("saver.mjs")) {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...r) => { if (ms === 5000) note("waits", ms); return real(fn, ms === 5000 ? 5 : ms, ...r); };
  process.on("exit", (code) => note("ended", code));
}
if (is("cli.mjs")) {
  const read = fs.readFileSync;
  fs.readFileSync = (p, ...r) => { if (String(p).endsWith(".jsonl")) note("transcript-reads", 1); return read(p, ...r); };
}
require("module").syncBuiltinESMExports();
`;
const MIN = 60_000;
const COUNT_LINE = /^(\d+) closed sessions are not fully saved yet; a later session start goes on with them$/;

let tmp, home, projDir, srv, posts, most, healthy, onSave;
beforeEach(async () => {
  tmp = tempDir();
  const base = join(tmp.dir, "Projekte für Zoë 日本"); // spaces and non-ASCII letters in every path
  home = join(base, "home");
  projDir = join(base, "my proj");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(join(tmp.dir, "recover-preload.cjs"), PRELOAD);
  posts = [];
  most = 0;
  healthy = () => true;
  onSave = () => undefined;
  let running = 0;
  srv = await mockServer(async ({ method, url, body }) => {
    if (url === "/health") return { status: healthy() ? 200 : 503 };
    if (method !== "POST" || !url.endsWith("/memories")) return undefined;
    const item = body.items[0], post = { id: item.document_id.split(":")[1], text: item.content, status: 200 };
    posts.push(post);
    most = Math.max(most, ++running);
    try {
      post.status = (await onSave(post)) ?? 200;
      await new Promise((r) => setTimeout(r, 20)); // room for a second save to show up beside this one
    } finally { running--; }
    return { status: post.status, json: { usage: { input_tokens: 10, output_tokens: 2 } } };
  });
});
afterEach(async () => { await srv.close(); await tmp.cleanup(); });

const sessions = () => join(home, "sessions");
const statePath = (id) => join(sessions(), `${id}.json`);
const lockPath = () => join(sessions(), ".recover.lock");
const ago = (p, ms) => { const t = (Date.now() - ms) / 1000; utimesSync(p, t, t); };
const noted = (f) => { try { return readFileSync(join(tmp.dir, f), "utf8").split("\n").filter(Boolean); } catch { return []; } };
const logLines = () => { try { return readFileSync(join(home, "logs", "saver.log"), "utf8").trim().split("\n").map((l) => l.slice(l.indexOf(" ") + 1)); } catch { return []; } };
const leftLines = () => logLines().filter((l) => /closed sessions/.test(l));
const saved = () => posts.filter((p) => p.status === 200).map((p) => p.id);
const env = (extra = {}) => ({ PAVII_MEMORY_HOME: home, PAVII_MEMORY_API: srv.url, FAKE_DIR: tmp.dir,
  NODE_OPTIONS: `--require "${join(tmp.dir, "recover-preload.cjs").replace(/\\/g, "/")}"`, ...extra });

/** A tracked session whose transcript changed `min` minutes ago; `state` replaces parts of its state. */
function session(id, min, state = {}) {
  const transcript = join(projDir, `${id}.jsonl`);
  writeTranscript(transcript, [user(`words of ${id}.`)]);
  ago(transcript, min * MIN);
  mkdirSync(sessions(), { recursive: true });
  writeFileSync(statePath(id), JSON.stringify({ transcript, bank: "b", saved: 0, startedAt: 1, pieces: 0, ...state }));
}
/** Four closed sessions, a the longest ended. Names and ages run in opposite order in the folder listing. */
const ORDER = ["d", "c", "b", "a"];
const four = () => ORDER.forEach((id, i) => session(id, 60 - i));

async function start(id = "self", more = {}, extra = {}) {
  const r = await run("hook.mjs", ["sessionstart"], { cwd: projDir, env: env(more), input: JSON.stringify({ session_id: id, cwd: projDir, source: "resume", ...extra }) });
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
}
const allEnded = async () => assert.ok(await waitFor(() => noted("ended").length === noted("spawned").length), "the spawned savers ended");
const recover = async (more) => { const r = await run("saver.mjs", ["recover", "self"], { cwd: projDir, env: env(more) }); assert.equal(r.code, 0, r.stderr); };
const status = async (...args) => (await run("cli.mjs", ["status", ...args], { cwd: projDir, env: env() })).stdout;
const unsaved = async () => Number(/^unsaved closed sessions: (\d+)$/m.exec(await status())?.[1]);

describe("recovery: which sessions, how many processes", () => {
  test("one session start, many closed sessions: one process saves them one at a time, longest ended first", async () => {
    const order = [];
    for (let k = 0; k < 12; k++) {
      const id = `s${String((k * 7) % 12).padStart(2, "0")}`; // neither the names nor the creation follow the age
      order.push(id);
      session(id, 100 - k);
    }
    session("edge", 16);
    order.push("edge");
    session("older-version", 15.5, { bank: undefined, startedAt: undefined, pieces: undefined });
    order.push("older-version");
    if (process.platform === "win32") session(order[0], 100, { transcript: join(projDir, `${order[0]}.jsonl`).replaceAll("\\", "/") });
    // none of these counts
    session("self", 200);
    session("recent", 14);
    session("all-saved", 200, { saved: 1 });
    session("gone", 200, { transcript: join(projDir, "deleted.jsonl") });
    session("elsewhere", 200, { transcript: "Z:\\no such folder\\é.jsonl" });
    session("no-transcript", 200, { transcript: undefined });
    for (const [id, text] of [["cut", '{"transcript":'], ["empty", ""], ["null", "null"], ["number", "5"]]) { session(id, 200); writeFileSync(statePath(id), text); }

    assert.equal(await unsaved(), order.length + 1); // status knows no starting session: it counts "self" too
    await start("self");
    await allEnded();
    assert.deepEqual(noted("spawned"), ["recover self"]);
    assert.deepEqual(saved(), order);
    for (const p of posts) assert.match(p.text, new RegExp(`words of ${p.id}\\.$`));
    assert.equal(most, 1);
    assert.deepEqual(leftLines(), []);
    assert.deepEqual(readdirSync(sessions()).filter((f) => !f.endsWith(".json")), []);

    await start("self");
    assert.deepEqual(noted("spawned"), ["recover self"], "nothing left to recover: nothing spawned");
  });

  test("no sessions folder: nothing spawned, 0 in the status; closed sessions with only tool lines are not sent", async () => {
    await start("self");
    assert.ok(!existsSync(sessions()));
    await recover(); // called without a sessions folder it still just ends
    assert.equal(await unsaved(), 0);
    session("tools", 60);
    writeTranscript(join(projDir, "tools.jsonl"), [toolResult()]);
    ago(join(projDir, "tools.jsonl"), 60 * MIN);
    await start("self");
    await allEnded();
    assert.deepEqual(noted("spawned"), ["recover self"]);
    assert.deepEqual(posts, []);
    assert.equal(await unsaved(), 0);
  });

  test("several session starts at once: one recovery works, the others end at once", async () => {
    four();
    let go;
    const release = new Promise((r) => { go = r; });
    onSave = async () => { await release; };
    await Promise.all(["n1", "n2", "n3", "n4"].map((id) => start(id)));
    assert.equal(noted("spawned").length, 4);
    assert.ok(await waitFor(() => noted("ended").length === 3 && posts.length === 1), "three ended while the first save was running");
    go();
    await allEnded();
    assert.deepEqual(saved(), ORDER);
    assert.equal(most, 1);
    assert.ok(!existsSync(lockPath()));
  });
});

describe("recovery: a stop loses nothing", () => {
  // `during` acts inside a save and may give its HTTP status; `after` ends the trouble
  const STOPS = {
    "daily limit": { env: { PAVII_MEMORY_DAILY_TOKENS: "12" }, sent: ["d"], left: ["c", "b", "a"] },
    // only the file is removed here: the `resume` command drops the unsaved turns on purpose (pause.test.mjs)
    "pause": { during: () => writeFileSync(join(home, "disabled"), ""), after: () => rmSync(join(home, "disabled")), sent: ["d"], left: ["c", "b", "a"], quiet: true },
    "server gone midway": { during: ({ id }) => { if (id === "c") { healthy = () => false; return 503; } }, sent: ["d", "c"], left: ["c", "b", "a"] },
    "one session fails": { during: ({ id }) => (id === "d" ? 500 : 200), sent: ORDER, left: ["d"] },
  };
  for (const [name, stop] of Object.entries(STOPS)) {
    test(name, async () => {
      four();
      const before = Object.fromEntries(ORDER.map((id) => [id, readFileSync(statePath(id), "utf8")]));
      onSave = stop.during ?? onSave;
      await start("self", stop.env);
      await allEnded();
      assert.deepEqual(posts.map((p) => p.id), stop.sent);
      for (const id of stop.left) assert.equal(readFileSync(statePath(id), "utf8"), before[id], `${id} keeps its state`);
      assert.ok(!existsSync(lockPath()));

      const said = leftLines();
      if (stop.quiet) assert.deepEqual(said, []); // not "a later session start goes on": `resume` drops them
      else {
        assert.equal(said.length, 1);
        assert.equal(Number(COUNT_LINE.exec(said[0])?.[1]), stop.left.length, said[0]); // the whole line: no text, id or path
        assert.equal(logLines().at(-1), said[0]);
      }
      assert.equal(await unsaved(), stop.left.length);

      healthy = () => true;
      onSave = () => undefined;
      stop.after?.();
      await start("next");
      await allEnded();
      assert.deepEqual(noted("spawned"), ["recover self", "recover next"]);
      assert.deepEqual(posts.slice(stop.sent.length).map((p) => p.id), stop.left);
      assert.deepEqual(saved().sort(), [...ORDER].sort(), "each session was saved exactly once");
      assert.equal(leftLines().length, said.length);
      assert.equal(await unsaved(), 0);
    });
  }
});

describe("recovery: a server that is still starting", () => {
  test("it is asked every 5 s, and the sessions are saved once it is up", async () => {
    four();
    healthy = () => noted("waits").length >= 3;
    await start();
    await allEnded();
    assert.deepEqual(noted("waits"), ["5000", "5000", "5000"]);
    assert.deepEqual(saved(), ORDER);
    assert.deepEqual(leftLines(), []);
  });

  test("it never comes: the recovery ends after about 3 minutes, says what is left and frees its lock", async () => {
    four();
    healthy = () => false;
    await start();
    await allEnded();
    const waited = noted("waits").length * 5;
    assert.ok(waited >= 150 && waited <= 200, `${waited} s`);
    assert.deepEqual(noted("ended"), ["0"]);
    assert.deepEqual(posts, []);
    assert.deepEqual(leftLines().map((l) => COUNT_LINE.exec(l)?.[1]), ["4"]);
    assert.ok(!existsSync(lockPath()));
    healthy = () => true;
    await start();
    await allEnded();
    assert.deepEqual(saved(), ORDER);
  });
});

test("the recovery lock: a fresh one is respected, one over 10 minutes is taken over, refreshed before each session", async () => {
  four();
  mkdirSync(lockPath());
  ago(lockPath(), 9 * MIN);
  await recover();
  assert.deepEqual([posts, noted("waits"), logLines()], [[], [], []]);
  assert.ok(existsSync(lockPath()), "another recovery's lock stays");

  ago(lockPath(), 11 * MIN);
  const ages = [];
  onSave = () => { ages.push(Date.now() - statSync(lockPath()).mtimeMs); ago(lockPath(), 9 * MIN); }; // as if each save took 9 minutes
  await recover();
  assert.deepEqual(saved(), ORDER);
  assert.ok(ages.every((a) => a < MIN), `lock ages at each save: ${ages}`);
  assert.ok(!existsSync(lockPath()));
});

test("status --json has no count and reads no transcript for it", async () => {
  four();
  const j = JSON.parse(await status("--json"));
  assert.deepEqual(Object.keys(j), ["name", "version", "server", "api", "bank", "memories", "stats", "tokensToday", "dailyTokens", "paused"]);
  assert.equal(noted("transcript-reads").length, 0);
  assert.equal(await unsaved(), 4);
  assert.equal(noted("transcript-reads").length, 4, "control: the plain status does read them");
});
