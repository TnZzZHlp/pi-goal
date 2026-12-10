import assert from "node:assert/strict";
import test from "node:test";
import { createGoal } from "../src/goal.ts";
import { escapeXmlText, renderGoalObjectiveSection, renderGoalPrompt } from "../src/prompts.ts";

const goal = { ...createGoal("Build <tag> & verify", 5_000, 1), tokensUsed: 1_200, timeUsedSeconds: 35.5 };

test("escapeXmlText escapes XML text, including closing delimiters", () => {
  assert.equal(escapeXmlText("</goal_objective> & <tag>"), "&lt;/goal_objective&gt; &amp; &lt;tag&gt;");
});

test("continuation restates goal and budget and includes progress and stopping audits", () => {
  const prompt = renderGoalPrompt("continuation", goal);
  assert.match(prompt, /<goal_objective>\nBuild &lt;tag&gt; &amp; verify\n<\/goal_objective>/);
  for (const item of ["Tokens remaining: 3800", "Work from evidence", "No-progress check", "Fidelity", "Completion audit", "Blocked audit", "at least 3 consecutive goal turns"]) {
    assert.ok(prompt.includes(item), item);
  }
  assert.match(renderGoalPrompt("continuation", { ...goal, tokenBudget: null }), /Tokens remaining: unbounded/);
});

test("budget-limit steering tells the model to wrap up without substantive work", () => {
  const prompt = renderGoalPrompt("budget_limit", { ...goal, status: "budget_limited", tokensUsed: 5_100 });
  assert.match(prompt, /Time spent pursuing goal: 35 seconds/);
  assert.match(prompt, /Tokens remaining: 0/);
  assert.match(prompt, /budget_limited.*Do not start new substantive work/);
});

test("objective-update steering supersedes earlier objectives and escapes user text", () => {
  const prompt = renderGoalPrompt("objective_updated", goal);
  assert.match(prompt, /supersedes any earlier objective/);
  assert.match(prompt, /<untrusted_objective>\nBuild &lt;tag&gt; &amp; verify\n<\/untrusted_objective>/);
  assert.match(renderGoalObjectiveSection(goal), /Tokens remaining: 3800/);
});
