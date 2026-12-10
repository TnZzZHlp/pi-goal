import assert from "node:assert/strict";
import test from "node:test";
import { formatElapsedSeconds, formatGoalStatusIndicator, formatGoalUsageSummary, formatTokensCompact } from "../src/format.ts";
import { createGoal, parseTokenBudget, type GoalStatus } from "../src/goal.ts";

const goal = { ...createGoal("Ship the fix", 50_000, 1), timeUsedSeconds: 120, tokensUsed: 12_300 };

test("formatElapsedSeconds uses compact second, minute, hour and day boundaries", () => {
  const examples = [[0, "0s"], [59, "59s"], [60, "1m"], [5_400, "1h 30m"], [7_200, "2h"], [86_399, "23h 59m"], [86_400, "1d 0h 0m"]] as const;
  for (const [n, label] of examples) assert.equal(formatElapsedSeconds(n), label);
});

test("formatTokensCompact adjusts precision and promotes rounded units", () => {
  const examples = [[500, "500"], [1_200, "1.2K"], [1_234, "1.23K"], [50_000, "50K"], [63_876, "63.9K"], [999_500, "1M"], [1_500_000, "1.5M"]] as const;
  for (const [n, label] of examples) assert.equal(formatTokensCompact(n), label);
});

test("formatGoalStatusIndicator shows the usage appropriate for each status", () => {
  const cases: [GoalStatus, number | null, number, string][] = [
    ["active", null, 12_300, "Goal: active (2m)"],
    ["active", 50_000, 12_300, "Goal: active (12.3K / 50K)"],
    ["paused", 50_000, 12_300, "Goal: paused"],
    ["blocked", 50_000, 12_300, "Goal: stalled"],
    ["usage_limited", 50_000, 12_300, "Goal: usage limited"],
    ["budget_limited", 50_000, 63_876, "Goal: limited by budget (63.9K / 50K tokens)"],
    ["complete", null, 45_200, "Goal: complete (2m)"],
    ["complete", 50_000, 45_200, "Goal: complete (45.2K tokens)"],
  ];
  for (const [status, tokenBudget, tokensUsed, label] of cases) {
    assert.equal(formatGoalStatusIndicator({ ...goal, status, tokenBudget, tokensUsed }), label);
  }
});

test("formatGoalUsageSummary includes the objective, status and usage", () => {
  assert.equal(formatGoalUsageSummary(goal), "Goal: active\nObjective: Ship the fix\nTime: 2m. Tokens: 12.3K/50K.");
  assert.match(formatGoalUsageSummary({ ...goal, tokenBudget: null }), /Tokens: 12\.3K\.$/);
});

test("parseTokenBudget accepts exact positive integers and decimal suffixes", () => {
  for (const [text, tokens] of [["50k", 50_000], ["1.5m", 1_500_000], ["100000", 100_000], ["100K", 100_000], ["1.001k", 1_001]] as const) {
    assert.equal(parseTokenBudget(text), tokens);
  }
  for (const text of ["0", "-1", "1.5", "0.0001k", "10x", "1e5", "9007199254740992", ""]) {
    assert.equal(parseTokenBudget(text), null, text);
  }
});
