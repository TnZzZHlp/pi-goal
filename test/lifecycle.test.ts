import assert from "node:assert/strict";
import test from "node:test";
import { assistant, harness } from "./harness.ts";

test("before_agent_start updates only the goal system prompt section", async () => {
  const h = harness();
  await h.run("--budget 50k Build <tests>");
  const sections = h.beforeStart();
  assert.equal(sections.other, "preserved");
  assert.match(sections.goal_objective, /Build &lt;tests&gt;/);
  assert.match(sections.goal_objective, /Token budget: 50000/);
  assert.match(sections.goal_objective, /update_goal/);
  await h.run("pause");
  assert.deepEqual(h.beforeStart(), { other: "preserved" });
});

test("before-settle appends a hidden continuation without replacing other drafts", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  const response = assistant(25);
  h.endTurn(response);
  h.emit("agent_end", { messages: [response] });
  const prior = { type: "custom" as const, customType: "other" };
  const result = h.beforeSettle("completed", [prior]);
  assert.equal(result?.continue, true);
  assert.deepEqual(result.entries?.[0], prior);
  const continuation = result.entries?.[1];
  assert.ok(continuation?.type === "custom_message");
  assert.equal(continuation.customType, "pi-goal-continuation");
  assert.equal(continuation.display, false);
  assert.match(String(continuation.content), /Tokens used: 25/);
});

test("turn and agent hooks account for usage once and never count idle time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const h = harness();
  await h.run("Ship it");
  t.mock.timers.tick(10_000);
  h.start();
  t.mock.timers.tick(1_250);
  const first = assistant(150);
  h.endTurn(first);
  h.emit("turn_start", { turnIndex: 1, timestamp: Date.now() });
  t.mock.timers.tick(750);
  const second = assistant(0);
  Object.assign(second.usage, { totalTokens: undefined, input: 10, output: 20, cacheRead: 5, cacheWrite: 2 });
  h.emit("agent_end", { messages: [first, second] });
  h.beforeSettle();
  const goal = await h.goal();
  assert.equal(goal.tokensUsed, 187);
  assert.equal(goal.timeUsedSeconds, 2);
  t.mock.timers.tick(15_000);
  assert.equal((await h.goal()).timeUsedSeconds, 2);
});

test("pause accounts in-flight time and applies late token usage to the same goal", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const h = harness();
  await h.run("Ship it");
  h.start();
  t.mock.timers.tick(1_500);
  await h.run("pause");
  t.mock.timers.tick(2_500);
  h.endTurn(assistant(40));
  const goal = await h.goal();
  assert.equal(goal.status, "paused");
  assert.equal(goal.timeUsedSeconds, 1.5);
  assert.equal(goal.tokensUsed, 40);
  assert.equal(h.beforeSettle(), undefined);
});

test("late usage for a replaced goal is not billed to the new goal", async () => {
  const h = harness();
  await h.run("First goal");
  h.start();
  await h.run("--budget 10 Second goal");
  h.endTurn(assistant(50));
  assert.equal((await h.goal()).tokensUsed, 0);
  assert.equal((await h.goal()).status, "active");
});

test("reaching the budget steers wrap-up and prevents further goal continuation", async () => {
  const h = harness();
  await h.run("--budget 50 Finish it");
  h.start();
  const response = assistant(52);
  h.endTurn(response);
  h.emit("agent_end", { messages: [response] });
  assert.equal((await h.tool("get_goal")).remainingTokens, 0);
  assert.equal((await h.goal()).status, "budget_limited");
  assert.equal(h.sent.length, 2);
  assert.match(String(h.sent[1][0].content), /has reached its token budget/);
  assert.deepEqual(h.sent[1][1], { triggerTurn: true, deliverAs: "steer" });
  assert.equal(h.beforeSettle(), undefined);
  h.settle();
  await h.run("resume");
  assert.match(h.notifications.at(-1)!, /cannot be resumed/);
});

test("a rate-limit retry that recovers does not stop the goal", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  const rateError = assistant(0, "error", "Too many requests");
  h.endTurn(rateError);
  h.emit("agent_end", { messages: [rateError] });
  assert.equal((await h.goal()).status, "active");
  h.start();
  const recovered = assistant(2);
  h.endTurn(recovered);
  h.emit("agent_end", { messages: [recovered] });
  assert.equal(h.beforeSettle()?.continue, true);
});

test("a terminal rate limit marks the goal usage-limited instead of continuing", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  h.emit("after_provider_response", { status: 429 });
  const rateError = assistant(0, "error", "Request failed");
  h.endTurn(rateError);
  h.emit("agent_end", { messages: [rateError] });
  assert.equal(h.beforeSettle("error"), undefined);
  assert.equal((await h.goal()).status, "usage_limited");
  h.settle();
  await h.run("resume");
  assert.equal((await h.goal()).status, "active");
});

test("provider usage-limit codes are recognized without HTTP status metadata", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  h.endTurn(assistant(0, "error", "usage_limit_reached"));
  assert.equal(h.beforeSettle("error"), undefined);
  assert.equal((await h.goal()).status, "usage_limited");
});

test("other errors stop automatic continuation without mislabeling usage", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  h.endTurn(assistant(0, "error", "Authentication failed"));
  assert.equal(h.beforeSettle("error"), undefined);
  assert.equal((await h.goal()).status, "active");
});

test("an interrupt suppresses continuation and pauses the active goal at settlement", async () => {
  const h = harness();
  await h.run("Ship it");
  h.start();
  h.endTurn(assistant(1, "aborted"));
  assert.equal(h.beforeSettle("aborted"), undefined);
  h.settle(true);
  assert.equal((await h.goal()).status, "paused");
  assert.equal(h.notifications.at(-1), "Goal paused after interrupt. Use /goal resume to continue.");
});

test("the live status ticks only while running and stops on shutdown", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 10_000 });
  const h = harness();
  await h.run("Ship it");
  h.start();
  t.mock.timers.tick(1_000);
  assert.equal(h.statuses.at(-1), "Goal: active (1s)");
  h.emit("session_shutdown", { reason: "quit" });
  const count = h.statuses.length;
  t.mock.timers.tick(1_000);
  assert.equal(h.statuses.length, count);
});

test("tree navigation and session starts restore the latest snapshot on their branch", async () => {
  const h = harness();
  await h.run("Original objective");
  const original = h.session.getLeafId()!;
  await h.run("edit Alternate objective");
  const alternate = h.session.getLeafId()!;
  await h.run("clear");
  const cleared = h.session.getLeafId()!;
  h.session.branch(original);
  h.emit("session_tree", { newLeafId: original });
  assert.equal((await h.goal()).objective, "Original objective");
  h.session.branch(alternate);
  h.emit("session_start", { reason: "fork" });
  assert.equal((await h.goal()).objective, "Alternate objective");
  h.session.branch(cleared);
  h.emit("session_start", { reason: "resume" });
  assert.equal((await h.tool("get_goal")).goal, null);
  assert.equal(h.statuses.at(-1), undefined);
  assert.equal(h.sent.length, 1);
});
