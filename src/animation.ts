import type { Theme } from "@earendil-works/pi-coding-agent";
import { formatElapsedSeconds, formatTokensCompact } from "./format.ts";
import type { ThreadGoal } from "./goal.ts";

export const ANIMATION_INTERVAL_MS = 120;
const PULSE_GLYPHS = ["·", "✧", "✦", "✧"] as const;
const SHIMMER_PAUSE_FRAMES = 8;

export function formatBudgetProgressBar(tokensUsed: number, tokenBudget: number, width = 4): string {
  const safeBudget = Math.max(1, tokenBudget);
  const ratio = Math.min(1, Math.max(0, tokensUsed / safeBudget));
  const units = ratio * width;
  let bar = "";
  for (let i = 0; i < width; i++) {
    const fill = units - i;
    if (fill >= 0.875) bar += "█";
    else if (fill >= 0.5) bar += "▓";
    else if (fill >= 0.2) bar += "▒";
    else bar += "░";
  }
  return bar;
}

export function renderShimmerText(text: string, frame: number, theme: Theme): string {
  const chars = [...text];
  const cycle = chars.length + SHIMMER_PAUSE_FRAMES;
  const center = (frame % cycle) - 1;
  return chars.map((ch, index) => {
    const distance = Math.abs(index - center);
    if (distance === 0) return theme.fg("accent", ch);
    if (distance === 1) return theme.fg("text", ch);
    return theme.fg("muted", ch);
  }).join("");
}

export function renderGoalBadge(options: {
  goal: ThreadGoal;
  theme: Theme;
  running: boolean;
  frame: number;
}): string {
  const { goal, theme, running, frame } = options;
  const used = formatTokensCompact(goal.tokensUsed);
  const time = formatElapsedSeconds(goal.timeUsedSeconds);
  const hasBudget = goal.tokenBudget !== null;
  const bar = hasBudget ? formatBudgetProgressBar(goal.tokensUsed, goal.tokenBudget!) : null;
  const budgetRatio = hasBudget ? `${used} / ${formatTokensCompact(goal.tokenBudget!)}` : null;

  switch (goal.status) {
    case "active": {
      const usageText = hasBudget ? `${bar} ${budgetRatio}` : time;
      const body = `Goal: active (${usageText})`;
      if (running) {
        const glyph = PULSE_GLYPHS[Math.floor(frame / 2) % PULSE_GLYPHS.length];
        return `${theme.fg("accent", glyph)} ${renderShimmerText(body, frame, theme)}`;
      }
      return `${theme.fg("accent", "✦")} ${theme.fg("muted", body)}`;
    }
    case "paused":
      return `${theme.fg("warning", "⏸")} ${theme.fg("dim", "Goal: paused")}`;
    case "blocked":
      return `${theme.fg("warning", "▲")} ${theme.fg("warning", "Goal: stalled")}`;
    case "usage_limited":
      return `${theme.fg("warning", "◌")} ${theme.fg("warning", "Goal: usage limited")}`;
    case "budget_limited": {
      const detail = hasBudget ? ` (${bar} ${budgetRatio} tokens)` : "";
      return `${theme.fg("error", "⊘")} ${theme.fg("error", `Goal: limited by budget${detail}`)}`;
    }
    case "complete": {
      const detail = hasBudget ? `${used} tokens` : time;
      return `${theme.fg("success", "✓")} ${theme.fg("success", `Goal: complete (${detail})`)}`;
    }
  }
}
