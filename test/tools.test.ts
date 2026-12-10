import assert from "node:assert/strict";
import test from "node:test";
import { assistant, harness } from "./harness.ts";

test("get_goal returns null goal and remaining tokens when no goal is set", async () => {
  assert.deepEqual(await harness().tool("get_goal"), { goal: null, remainingTokens: null });
});

test("create_goal validates inputs and refuses to replace an unfinished goal", async () => {
  const h = harness();
  await assert.rejects(h.tool("create_goal", { objective: "  " }), /must not be empty/);
  await assert.rejects(h.tool("create_goal", { objective: "Ship it", token_budget: 0 }), /positive safe integer/);
  const { goal, remainingTokens } = await h.tool("create_goal", { objective: " Ship it ", token_budget: 100 });
  assert.equal(goal?.objective, "Ship it");
  assert.equal(goal.status, "active");
  assert.equal(remainingTokens, 100);
  assert.equal(h.statuses.at(-1), "Goal: active (0 / 100)");
  await assert.rejects(h.tool("create_goal", { objective: "Replace it" }), /unfinished goal/);
  await h.tool("update_goal", { status: "complete" });
  await h.tool("create_goal", { objective: "Next release" });
  assert.equal((await h.goal()).objective, "Next release");
});

test("update_goal complete reports budget usage from the current tool-calling response", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const h = harness();
  await h.run("--budget 100 Ship it");
  h.start();
  t.mock.timers.tick(2_000);
  const message = assistant(60, "toolUse");
  h.emit("message_end", { message });
  const result = await h.tool("update_goal", { status: "complete" });
  assert.equal(result.goal?.status, "complete");
  assert.equal(result.goal?.tokensUsed, 60);
  assert.equal(result.goal?.timeUsedSeconds, 2);
  assert.equal(result.remainingTokens, 40);
  assert.match(result.completionBudgetReport!, /60 \/ 100 tokens/);
  h.endTurn(message);
  assert.equal((await h.goal()).tokensUsed, 60);
  assert.equal(h.beforeSettle(), undefined);
  await h.run("resume");
  assert.match(h.notifications.at(-1)!, /cannot be resumed/);
});

test("a tool call from before an objective edit cannot complete the edited goal", async () => {
  const h = harness();
  await h.run("Original objective");
  h.start();
  await h.run("edit New objective");
  await assert.rejects(h.tool("update_goal", { status: "complete" }), /goal changed during this turn/);
  assert.equal((await h.goal()).status, "active");
  h.settle();
});

test("update_goal supports pause but cannot override the budget or activate a goal", async () => {
  const h = harness();
  await h.tool("create_goal", { objective: "Ship it", token_budget: 10 });
  await assert.rejects(h.tool("update_goal", { status: "active" }), /complete, blocked, or paused/);
  h.start();
  h.emit("message_end", { message: assistant(11, "toolUse") });
  const result = await h.tool("update_goal", { status: "paused" });
  assert.equal(result.goal?.status, "budget_limited");
  h.settle();
  await h.run("clear");
  await h.tool("create_goal", { objective: "Ship it later" });
  assert.equal((await h.tool("update_goal", { status: "paused" })).goal?.status, "paused");
  assert.equal(h.beforeSettle(), undefined);
});

test("blocked requires three goal turns, not three tool rounds, and resets on resume", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  for (let i = 0; i < 3; i++) {
    h.endTurn(assistant(1));
    h.emit("turn_start", { turnIndex: i + 1, timestamp: Date.now() });
  }
  await assert.rejects(h.tool("update_goal", { status: "blocked" }), /only 1 goal turn/);
  for (let i = 0; i < 2; i++) {
    h.emit("agent_end", { messages: [] });
    assert.equal(h.beforeSettle()?.continue, true);
    h.start();
  }
  assert.equal((await h.tool("update_goal", { status: "blocked" })).goal?.status, "blocked");
  assert.equal(h.beforeSettle(), undefined);
  h.settle();
  await h.run("resume");
  h.start();
  await assert.rejects(h.tool("update_goal", { status: "blocked" }), /only 1 goal turn/);
});
