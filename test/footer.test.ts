import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import { ANIMATION_INTERVAL_MS, formatBudgetProgressBar, renderGoalBadge, renderShimmerText } from "../src/animation.ts";
import { renderInlineFooter } from "../src/footer.ts";
import type { ThreadGoal } from "../src/goal.ts";
import { assistant, harness } from "./harness.ts";

const plainTheme = {
  fg: (_color: string, text: string) => text,
} as unknown as Theme;

const taggedTheme = {
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
} as unknown as Theme;

function makeFooterData(statuses: [string, string][] = []): ReadonlyFooterDataProvider {
  return {
    getGitBranch: () => "main",
    getExtensionStatuses: () => new Map(statuses),
    getAvailableProviderCount: () => 2,
    onBranchChange: () => () => {},
  };
}

function sampleGoal(overrides: Partial<ThreadGoal> = {}): ThreadGoal {
  return {
    goalId: "goal-1",
    objective: "Ship it",
    status: "active",
    tokenBudget: 50_000,
    tokensUsed: 25_000,
    timeUsedSeconds: 120,
    createdAtMs: 0,
    updatedAtMs: 0,
    ...overrides,
  };
}

test("formatBudgetProgressBar renders smooth 4-cell sub-character progress", () => {
  assert.equal(formatBudgetProgressBar(0, 50_000), "░░░░");
  assert.equal(formatBudgetProgressBar(12_500, 50_000), "█░░░");
  assert.equal(formatBudgetProgressBar(25_000, 50_000), "██░░");
  assert.equal(formatBudgetProgressBar(31_250, 50_000), "██▓░");
  assert.equal(formatBudgetProgressBar(50_000, 50_000), "████");
  assert.equal(formatBudgetProgressBar(80_000, 50_000), "████");
});

test("renderShimmerText sweeps an accent highlight across characters", () => {
  const frame1 = renderShimmerText("Goal", 1, taggedTheme);
  const frame2 = renderShimmerText("Goal", 2, taggedTheme);
  assert.match(frame1, /^<accent>G<\/accent><text>o<\/text><muted>a<\/muted><muted>l<\/muted>$/);
  assert.match(frame2, /^<text>G<\/text><accent>o<\/accent><text>a<\/text><muted>l<\/muted>$/);
});

test("renderGoalBadge renders animated shimmer with budget bar and static icons for non-active states", () => {
  const runningBadge = renderGoalBadge({ goal: sampleGoal(), theme: plainTheme, running: true, frame: 4 });
  assert.equal(runningBadge, "✦ Goal: active (██░░ 25K / 50K)");

  const pausedBadge = renderGoalBadge({ goal: sampleGoal({ status: "paused" }), theme: plainTheme, running: false, frame: 0 });
  assert.equal(pausedBadge, "⏸ Goal: paused");

  const blockedBadge = renderGoalBadge({ goal: sampleGoal({ status: "blocked" }), theme: plainTheme, running: false, frame: 0 });
  assert.equal(blockedBadge, "▲ Goal: stalled");

  const limitedBadge = renderGoalBadge({
    goal: sampleGoal({ status: "budget_limited", tokensUsed: 63_876 }),
    theme: plainTheme,
    running: false,
    frame: 0,
  });
  assert.equal(limitedBadge, "⊘ Goal: limited by budget (████ 63.9K / 50K tokens)");

  const completeBadge = renderGoalBadge({
    goal: sampleGoal({ status: "complete", tokensUsed: 45_200 }),
    theme: plainTheme,
    running: false,
    frame: 0,
  });
  assert.equal(completeBadge, "✓ Goal: complete (45.2K tokens)");
});

test("renderInlineFooter merges goal badge into line 2 without adding a third line", () => {
  const h = harness();
  h.session.appendMessage(assistant(1_250));
  const ctx = {
    ...h.mockContext,
    getContextUsage: () => ({ tokens: 20_000, contextWindow: 200_000, percent: 10 }),
    model: { id: "gpt-5.4", provider: "openai-codex", contextWindow: 200_000, reasoning: true },
    thinkingLevel: "high",
  } as unknown as ExtensionContext;

  const lines = renderInlineFooter({
    ctx,
    theme: plainTheme,
    footerData: makeFooterData([["other-ext", "other status"], ["pi-goal", "ignored duplicate"]]),
    goalBadge: "✦ Goal: active (█░░░ 12.5K / 50K)",
    width: 140,
  });

  assert.equal(lines.length, 2);
  assert.match(lines[0], /\(main\)$/);
  assert.match(lines[1], /10\.0%\/200k • ✦ Goal: active \(█░░░ 12\.5K \/ 50K\) • other status/);
  assert.doesNotMatch(lines[1], /ignored duplicate/);
  assert.match(lines[1], /\(openai-codex\) gpt-5\.4 • high$/);
});

test("TUI mode installs an animated inline footer instead of a separate status line and restores it on clear", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 10_000 });
  const h = harness();
  let renderRequests = 0;
  let activeFooter: { render(width: number): readonly string[]; dispose?(): void } | undefined;
  let setFooterCalls = 0;
  let clearedFooter = false;

  Object.assign(h.mockContext, {
    mode: "tui",
    getContextUsage: () => ({ tokens: 1_000, contextWindow: 100_000, percent: 1 }),
    model: { id: "test-model", provider: "openai", contextWindow: 100_000, reasoning: false },
    thinkingLevel: "off",
    ui: {
      ...h.mockContext.ui,
      setFooter: (factory: Parameters<ExtensionContext["ui"]["setFooter"]>[0]) => {
        setFooterCalls++;
        activeFooter?.dispose?.();
        if (!factory) {
          activeFooter = undefined;
          clearedFooter = true;
          return;
        }
        clearedFooter = false;
        activeFooter = factory(
          { requestRender: () => { renderRequests++; } } as never,
          taggedTheme,
          makeFooterData(),
        );
      },
    },
  });

  await h.run("--budget 50k Ship it");
  assert.equal(setFooterCalls, 1);
  assert.ok(activeFooter);
  assert.ok(h.statuses.every((s) => s === undefined));

  const linesBeforeRun = activeFooter.render(140);
  assert.equal(linesBeforeRun.length, 2);
  assert.match(linesBeforeRun[1], /Goal: active \(░░░░ 0 \/ 50K\)/);

  h.start();
  const beforeTick = renderRequests;
  const frame0 = activeFooter.render(140)[1];
  t.mock.timers.tick(ANIMATION_INTERVAL_MS * 2);
  assert.equal(renderRequests, beforeTick + 2);
  const frame2 = activeFooter.render(140)[1];
  assert.notEqual(frame2, frame0);

  h.ui.confirm = true;
  await h.run("clear");
  assert.equal(clearedFooter, true);
  assert.equal(activeFooter, undefined);

  const afterClear = renderRequests;
  t.mock.timers.tick(ANIMATION_INTERVAL_MS * 5);
  assert.equal(renderRequests, afterClear);
});
