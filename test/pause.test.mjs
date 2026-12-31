// Pause and resume across hooks, savers and commands: nothing said while paused is ever sent, by any path.
// No test waits a fixed time. A hook's detached savers are counted when spawned and when they exit (the preload
// below), so "nothing was sent" is checked after all of them ended. A pause or resume that must fall inside a running
// saver or hook is done by that process itself (FAKE_STEPS), or by the mock server while it holds the save request.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mockServer, run, src, tempDir, user, waitFor, writeTranscript } from "./helpers.mjs";

// FAKE_STEPS: {point: [step, ...]}, run once when the process gets to that point:
//   read    a saver is about to read the transcript       exists  a saver is about to look for the pause file
//   mkdir   a hook has passed its pause check
// A step is {append: line} (to the transcript) or {run: [script, ...args], input}.
const PRELOAD = String.raw`
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { FAKE_DIR, FAKE_TRANSCRIPT, FAKE_STEPS, NODE_OPTIONS, ...rest } = process.env;
const [script, , id] = process.argv.slice(1);
const is = (name) => path.basename(script || "") === name;
const note = (f) => fs.appendFileSync(path.join(FAKE_DIR, f), id + "\n");
if (is("hook.mjs")) {
  const spawn = cp.spawn;
  cp.spawn = (cmd, args, opts) => { if (args[1] === "flush" || args[1] === "recover") note("savers-spawned"); return spawn(cmd, args, opts); };
}
if (is("saver.mjs") && !FAKE_STEPS) process.on("exit", () => note("savers-ended"));
if (FAKE_STEPS && (is("saver.mjs") || is("hook.mjs"))) {
  const steps = JSON.parse(FAKE_STEPS);
  const at = (point) => {
    const todo = steps[point] || [];
    delete steps[point];
    for (const s of todo) {
      if (s.append) fs.appendFileSync(FAKE_TRANSCRIPT, s.append + "\n");
      else cp.execFileSync(process.execPath, s.run, { env: rest, input: s.input || "", windowsHide: true });
    }
    if (todo.length) fs.appendFileSync(path.join(FAKE_DIR, "steps-done"), point + "\n");
  };
  const wrap = (name, point, hit) => { const real = fs[name]; fs[name] = (p, ...a) => { if (hit(p)) at(point); return real(p, ...a); }; };
  wrap("readFileSync", "read", (p) => p === FAKE_TRANSCRIPT);
  wrap("existsSync", "exists", (p) => is("saver.mjs") && path.basename(String(p)) === "disabled");
  wrap("mkdirSync", "mkdir", (p) => is("hook.mjs") && p === process.env.PAVII_MEMORY_HOME);
}
require("module").syncBuiltinESMExports();
`;
const BEFORE = "said-before-the-pause", DURING = "said-while-paused", AFTER = "said-after-the-resume";
const SAVED = { status: 200, json: { usage: { input_tokens: 10, output_tokens: 2 } } };

let tmp, srv, transcript, projDir;
const pauseFile = () => join(tmp.home, "disabled");
const sessions = () => join(tmp.home, "sessions");
const statePath = (id) => join(sessions(), `${id}.json`);
const readState = (id) => JSON.parse(readFileSync(statePath(id), "utf8"));
const say = (text, path = transcript) => appendFileSync(path, `${user(text)}\n`);
const saves = () => srv.requests.filter((r) => r.method === "POST" && r.url.endsWith("/memories")).map((r) => r.body.items[0]);
const sent = () => saves().map((i) => i.content).join("\n");
const lines = (f) => { try { return readFileSync(join(tmp.dir, f), "utf8").split("\n").filter(Boolean); } catch { return []; } };

const env = (extra = {}) => ({ PAVII_MEMORY_HOME: tmp.home, PAVII_MEMORY_API: srv.url, PAVII_MEMORY_BATCH: "1", ...extra });
const preload = (steps) => ({
  NODE_OPTIONS: `--require "${join(tmp.dir, "pause-preload.cjs").replace(/\\/g, "/")}"`, FAKE_DIR: tmp.dir,
  FAKE_TRANSCRIPT: transcript, ...(steps && { FAKE_STEPS: JSON.stringify(steps) }),
});
const cli = (...args) => run("cli.mjs", args, { cwd: projDir, env: env() });
async function pause() { assert.equal((await cli("pause")).stdout.trim(), "paused"); }
async function resume() { const r = await cli("resume"); assert.equal(r.stdout.trim(), "resumed", r.stderr); }
const event = (extra = {}) => ({ session_id: "s1", transcript_path: transcript, cwd: projDir, ...extra });
/** Run a hook, then wait until every saver it started has ended. */
async function hook(phase, extra = {}, { env: more = {}, steps } = {}) {
  const r = await run("hook.mjs", [phase], { cwd: projDir, input: JSON.stringify(event(extra)), env: env({ ...preload(steps), ...more }) });
  assert.equal(r.code, 0);
  assert.ok(await waitFor(() => lines("savers-ended").length === lines("savers-spawned").length), "savers ended");
}
/** Run one saver to its end; resolves to what it printed. */
async function flush({ steps, env: more = {}, force = true } = {}) {
  const r = await run("saver.mjs", ["flush", "s1", ...(force ? ["--force"] : [])], { cwd: projDir, env: env({ ...(steps && preload(steps)), ...more }) });
  for (const point of Object.keys(steps || {})) assert.ok(lines("steps-done").includes(point), `test bug: the steps at "${point}" did not run`);
  return r.stdout.trim();
}
/** After a resume: the next hook, something said, session end. Exactly what was said then is saved. */
async function onlyAfterIsSaved() {
  await hook("prompt");
  say(AFTER);
  await hook("sessionend");
  assert.ok(sent().includes(AFTER), "what is said after the resume is saved");
  assert.ok(!sent().includes(DURING), "nothing said while paused is sent");
}

beforeEach(async () => {
  tmp = tempDir();
  projDir = join(tmp.dir, "myproj");
  mkdirSync(projDir, { recursive: true });
  transcript = join(projDir, "t.jsonl");
  writeTranscript(transcript, []);
  writeFileSync(join(tmp.dir, "pause-preload.cjs"), PRELOAD);
  srv = await mockServer(({ method, url }) => (method === "POST" && url.endsWith("/memories") ? SAVED : undefined));
});
afterEach(async () => { await srv.close(); await tmp.cleanup(); });

describe("pause, talk, resume: hooks", () => {
  // what runs first after the resume
  const next = {
    "stop hook": () => hook("stop"),
    "session end": () => hook("sessionend"),
    "prompt": () => hook("prompt"),
    "the session is resumed": () => hook("sessionstart", { source: "resume" }),
    "the session is compacted": () => hook("sessionstart", { source: "compact" }),
  };
  for (const [name, first] of Object.entries(next)) {
    test(`first ${name}: neither the paused nor the unsaved earlier turns are sent, later ones are`, async () => {
      await hook("sessionstart", { source: "startup" });
      say(BEFORE); // not saved: no stop hook ran
      await pause();
      say(DURING);
      await hook("stop");
      await resume();
      await first();
      assert.deepEqual(saves(), []);
      await onlyAfterIsSaved();
      assert.ok(!sent().includes(BEFORE), "unsaved turns from before the pause are dropped");
    });
  }

  test("what was saved before the pause is not sent again", async () => {
    await hook("sessionstart", { source: "startup" });
    say(BEFORE);
    await hook("stop");
    assert.equal(saves().length, 1);
    await pause();
    say(DURING);
    await hook("sessionend");
    await resume();
    await onlyAfterIsSaved();
    assert.equal(saves().length, 2);
    assert.ok(!saves()[1].content.includes(BEFORE));
  });

  // Hindsight replaces a document whose id is sent again, so the piece saved before the pause would be deleted.
  test("the first save after a resume does not reuse a document id from before the pause", async () => {
    await hook("sessionstart", { source: "startup" });
    say(BEFORE);
    await hook("stop");
    await pause();
    await resume();
    await onlyAfterIsSaved();
    const ids = saves().map((i) => i.document_id);
    assert.equal(new Set(ids).size, ids.length, `document ids: ${ids}`);
  });

  test("a second pause in the same session works like the first", async () => {
    await hook("sessionstart", { source: "startup" });
    for (let i = 0; i < 2; i++) {
      await pause();
      say(DURING);
      await resume();
      await onlyAfterIsSaved();
    }
    assert.equal(saves().length, 2);
  });

  for (const first of ["stop", "prompt", "sessionend"]) {
    test(`a session started while paused, first hook after the resume: ${first}`, async () => {
      await pause();
      await hook("sessionstart", { source: "startup" });
      say(DURING);
      await hook("stop");
      assert.ok(!existsSync(statePath("s1")), "not tracked while paused");
      await resume();
      await hook(first);
      assert.deepEqual(saves(), []);
      await onlyAfterIsSaved();
    });
  }

  test("a session start that began before the pause and ends after the resume", async () => {
    const steps = { mkdir: [{ run: [src("cli.mjs"), "pause"] }, { append: user(DURING) }, { run: [src("cli.mjs"), "resume"] }] };
    await hook("sessionstart", { source: "startup" }, { steps });
    assert.deepEqual(lines("steps-done"), ["mkdir"]);
    await onlyAfterIsSaved();
  });
});

describe("pause, talk, resume: recovery of closed sessions", () => {
  for (const paused of [false, true]) {
    test(paused ? "a session closed while paused is not recovered" : "control: without a pause the same session is recovered", async () => {
      const closed = join(projDir, "closed.jsonl");
      writeTranscript(closed, []);
      await hook("sessionstart", { session_id: "closed", transcript_path: closed, source: "startup" });
      say(BEFORE, closed);
      if (paused) await pause();
      say(DURING, closed);
      const t = Date.now() / 1000 - 16 * 60; // closed: no change for more than 15 minutes
      utimesSync(closed, t, t);
      if (paused) {
        await hook("sessionstart", { source: "startup" }); // another session, still paused
        await resume();
      }
      await hook("sessionstart", { source: "startup" });
      assert.equal(sent().includes(DURING), !paused);
      assert.equal(saves().length, paused ? 0 : 1);
    });
  }
});

describe("a saver running at the moment of a pause or resume", () => {
  const PAUSE = { run: [src("cli.mjs"), "pause"] }, RESUME = { run: [src("cli.mjs"), "resume"] };
  const talk = { append: user(DURING) };
  const stop = () => ({ run: [src("hook.mjs"), "stop"], input: JSON.stringify(event()) });
  beforeEach(async () => { await hook("sessionstart", { source: "startup" }); say(BEFORE); });

  const cases = [
    ["pause just before it reads the transcript", () => ({ read: [PAUSE, talk] }), true],
    ["pause and resume just before it reads the transcript", () => ({ read: [PAUSE, talk, RESUME] }), false],
    ["pause, resume and the next hook just before it reads the transcript", () => ({ read: [PAUSE, talk, RESUME, stop()] }), false],
    ["pause before it reads, resume when it looks for the pause", () => ({ read: [PAUSE, talk], exists: [RESUME] }), false],
    ["pause before it reads, resume and the next hook when it looks for the pause", () => ({ read: [PAUSE, talk], exists: [RESUME, stop()] }), false],
  ];
  for (const [name, steps, stillPaused] of cases) {
    test(`${name}: it sends nothing`, async () => {
      assert.equal(await flush({ steps: steps() }), "paused");
      assert.deepEqual(saves(), []);
      assert.equal(existsSync(pauseFile()), stillPaused);
      assert.deepEqual(readdirSync(sessions()).filter((f) => f.endsWith(".lock")), [], "no lock left");
      if (stillPaused) await resume();
      await onlyAfterIsSaved();
    });
  }

  /** The saver has sent its request; `during` runs before the server answers. */
  async function whileSending(during) {
    let held = 0;
    srv.setHandler(async ({ method, url }) => {
      if (method !== "POST" || !url.endsWith("/memories")) return undefined;
      if (held++ === 0) await during();
      return SAVED;
    });
    assert.equal(await flush(), "saved");
    assert.ok(sent().includes(BEFORE) && !sent().includes(DURING));
  }

  test("pause while its request is running, resume later", async () => {
    await whileSending(async () => { await pause(); say(DURING); });
    await resume();
    await onlyAfterIsSaved();
    assert.equal(saves().length, 2);
  });

  test("pause and resume while its request is running: its old position does not come back", async () => {
    await whileSending(async () => { await pause(); say(DURING); await resume(); });
    assert.ok(!existsSync(statePath("s1")));
    await onlyAfterIsSaved();
  });

  test("pause, resume and the next hook while its request is running: the new position stays", async () => {
    let fresh;
    await whileSending(async () => { await pause(); say(DURING); await resume(); await hook("stop"); fresh = readState("s1"); });
    assert.equal(fresh.saved, 2);
    assert.deepEqual(readState("s1"), fresh);
    await onlyAfterIsSaved();
  });

  test("a saver started while paused sends nothing and changes nothing", async () => {
    await pause();
    say(DURING);
    const before = readFileSync(statePath("s1"), "utf8");
    assert.equal(await flush(), "paused");
    assert.deepEqual(saves(), []);
    assert.equal(readFileSync(statePath("s1"), "utf8"), before);
  });
});

test("daily limit reached before the pause: the waiting turns are not sent once there is room again", async () => {
  await hook("sessionstart", { source: "startup" });
  say(BEFORE);
  assert.equal(await flush({ env: { PAVII_MEMORY_DAILY_TOKENS: "0" } }), "limit");
  await pause();
  say(DURING);
  await resume();
  assert.equal(await flush(), "no-state");
  await hook("sessionend");
  assert.deepEqual(saves(), []);
  await onlyAfterIsSaved();
  assert.ok(!sent().includes(BEFORE));
});

describe("resume", () => {
  test("without a pause it changes nothing: unsaved turns are still saved", async () => {
    await hook("sessionstart", { source: "startup" });
    say(BEFORE);
    const before = [readFileSync(statePath("s1"), "utf8"), statSync(statePath("s1")).mtimeMs, readdirSync(tmp.home)];
    await resume();
    assert.deepEqual([readFileSync(statePath("s1"), "utf8"), statSync(statePath("s1")).mtimeMs, readdirSync(tmp.home)], before);
    await hook("stop");
    assert.ok(sent().includes(BEFORE));
  });

  test("without a pause and without a home: exit 0, nothing created", async () => {
    const r = await cli("resume");
    assert.equal(r.code, 0);
    assert.ok(!existsSync(tmp.home));
  });

  test("paused with no session ever tracked: resumes", async () => {
    await pause();
    await resume();
    assert.ok(!existsSync(pauseFile()));
  });

  test("a state file that cannot be deleted: exit 1, still paused, nothing sent; a later resume works", async () => {
    await hook("sessionstart", { source: "startup" });
    await pause();
    say(DURING);
    // a folder with a state file's name: rmSync refuses it on every system, for every user. Listed before and after s1.
    const stuck = ["a", "z"].map(statePath);
    for (const p of stuck) mkdirSync(p);
    const r = await cli("resume");
    assert.equal(r.code, 1);
    assert.match(r.stderr, /^pavii-memory: /);
    assert.equal(r.stdout, "", "does not say resumed");
    assert.ok(existsSync(pauseFile()));
    assert.match((await cli("status")).stdout, /^paused: yes$/m);
    await hook("stop");
    await hook("sessionend");
    assert.deepEqual(saves(), []);

    for (const p of stuck) rmSync(p, { recursive: true });
    await resume();
    await onlyAfterIsSaved();
  });
});
