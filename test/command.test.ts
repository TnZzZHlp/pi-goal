import assert from "node:assert/strict";
import test from "node:test";
import { assistant, harness } from "./harness.ts";

test("bare /goal reports usage when no goal exists and completes subcommands", async () => {
  const h = harness();
  await h.run("");
  assert.match(h.notifications[0], /^Usage: \/goal .*\nNo goal is currently set\.$/);
  assert.deepEqual(await h.command.getArgumentCompletions?.(""), ["clear", "edit", "pause", "resume"].map((value) => ({ value, label: value })));
});

test("setting a goal validates the budget and kicks off a run", async () => {
  const h = harness();
  await h.run("--budget -1 bad");
  await h.run("--budget 100k");
  assert.equal((await h.tool("get_goal")).goal, null);
  await h.run("--budget 100k Deliver the release");
  const goal = await h.goal();
  assert.match(goal.goalId, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(goal.objective, "Deliver the release");
  assert.equal(goal.tokenBudget, 100_000);
  assert.deepEqual(h.sent[0][1], { triggerTurn: true, deliverAs: "steer" });
  assert.equal(h.statuses.at(-1), "Goal: active (0 / 100K)");
});

test("replacing an unfinished goal requires UI confirmation and resets usage", async () => {
  const h = harness();
  await h.run("--budget 500 First goal");
  h.start();
  const message = assistant(40);
  h.endTurn(message);
  h.emit("agent_end", { messages: [message] });
  const original = await h.goal();
  h.ui.confirm = false;
  await h.run("Second goal");
  assert.deepEqual(await h.goal(), original);
  h.ui.confirm = true;
  await h.run("Second goal");
  const next = await h.goal();
  assert.notEqual(next.goalId, original.goalId);
  assert.equal(next.tokenBudget, null);
  assert.equal(next.tokensUsed, 0);
  assert.match(String(h.sent.at(-1)?.[0].content), /Second goal/);
  assert.deepEqual(h.confirmations, ["Replace goal?", "Replace goal?"]);
});

test("the action menu pauses a goal and resume starts an idle run", async () => {
  const h = harness();
  await h.run("Ship it");
  h.ui.select = "Pause";
  await h.run("");
  assert.match(h.menus[0].title, /Objective: Ship it/);
  assert.equal(h.menus[0].choices[0], "Pause");
  assert.equal((await h.goal()).status, "paused");
  await h.run("resume");
  assert.equal((await h.goal()).status, "active");
  assert.equal(h.sent.length, 2);
  await h.run("resume");
  assert.match(h.notifications.at(-1)!, /already active/);
});

test("edit preserves state and steers an active streaming goal", async () => {
  const h = harness();
  await h.run("--budget 50k Ship it");
  h.start();
  h.endTurn(assistant(10));
  const original = await h.goal();
  await h.run("edit Ship it with tests");
  assert.match(String(h.sent.at(-1)?.[0].content), /supersedes any earlier objective/);
  h.settle();
  h.ui.editor = "Ship and verify";
  await h.run("edit");
  const { updatedAtMs: _previous, objective: _old, ...unchanged } = original;
  const { updatedAtMs: _updated, objective, ...edited } = await h.goal();
  assert.deepEqual(edited, unchanged);
  assert.equal(objective, "Ship and verify");
  assert.equal(h.sent.length, 2);
});

test("clear confirms an unfinished goal and persists a null snapshot", async () => {
  const h = harness();
  await h.run("Ship it");
  h.ui.confirm = false;
  await h.run("clear");
  assert.equal((await h.goal()).status, "active");
  h.ui.confirm = true;
  await h.run("clear");
  assert.deepEqual(await h.tool("get_goal"), { goal: null, remainingTokens: null });
  assert.equal(h.statuses.at(-1), undefined);
  const entry = h.session.getLeafEntry();
  assert.ok(entry?.type === "custom");
  assert.equal(entry.customType, "pi-goal-state");
  assert.deepEqual(entry.data, { goal: null });
});

test("non-UI commands provide feedback and replace or clear without dialogs", async (t) => {
  const h = harness();
  h.mockContext.hasUI = false;
  let output = "";
  t.mock.method(process.stderr, "write", (text: string) => { output += text; return true; });
  await h.run("First goal");
  await h.run("Second goal");
  await h.run("");
  assert.match(output, /Objective: Second goal/);
  await h.run("clear");
  assert.equal((await h.tool("get_goal")).goal, null);
  assert.equal(h.confirmations.length, 0);
  assert.equal(h.statuses.length, 0);
});

test("pause and clear steer an active streaming run and stay silent when idle", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  await h.run("pause");
  assert.equal(h.sent.length, 2);
  assert.match(String(h.sent[1][0].content), /paused the goal/);
  assert.deepEqual(h.sent[1][1], { triggerTurn: true, deliverAs: "steer" });

  await h.run("resume");
  h.ui.confirm = true;
  await h.run("clear");
  assert.equal(h.sent.length, 3);
  assert.match(String(h.sent[2][0].content), /cleared the goal/);
  assert.deepEqual(h.sent[2][1], { triggerTurn: true, deliverAs: "steer" });

  h.settle();
  await h.run("Idle goal");
  assert.equal(h.sent.length, 4);
  await h.run("pause");
  assert.equal(h.sent.length, 4);
});
