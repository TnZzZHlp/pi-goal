import type { GoalStatus, ThreadGoal } from "./goal.ts";

const labels: Record<GoalStatus, string> = {
  active: "active",
  paused: "paused",
  blocked: "stalled",
  usage_limited: "usage limited",
  budget_limited: "limited by budget",
  complete: "complete",
};

export function formatElapsedSeconds(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 60) return `${whole}s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h ${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function formatTokensCompact(tokens: number): string {
  if (tokens < 1_000) return String(Math.max(0, tokens));
  const [unit, suffix] = tokens >= 999_500_000_000 ? [1_000_000_000_000, "T"]
    : tokens >= 999_500_000 ? [1_000_000_000, "B"]
    : tokens >= 999_500 ? [1_000_000, "M"] : [1_000, "K"];
  const scaled = tokens / unit;
  const decimals = scaled < 10 ? 2 : scaled < 100 ? 1 : 0;
  return `${Number(scaled.toFixed(decimals))}${suffix}`;
}

export function formatGoalStatusIndicator(goal: ThreadGoal): string {
  const label = `Goal: ${labels[goal.status]}`;
  const time = formatElapsedSeconds(goal.timeUsedSeconds);
  const used = formatTokensCompact(goal.tokensUsed);
  const ratio = goal.tokenBudget === null ? null : `${used} / ${formatTokensCompact(goal.tokenBudget)}`;
  switch (goal.status) {
    case "active": return `${label} (${ratio ?? time})`;
    case "complete": return `${label} (${ratio === null ? time : `${used} tokens`})`;
    case "budget_limited": return ratio === null ? label : `${label} (${ratio} tokens)`;
    default: return label;
  }
}

export function formatGoalUsageSummary(goal: ThreadGoal): string {
  const used = formatTokensCompact(goal.tokensUsed);
  const tokens = goal.tokenBudget === null ? used : `${used}/${formatTokensCompact(goal.tokenBudget)}`;
  return `Goal: ${labels[goal.status]}\nObjective: ${goal.objective}\nTime: ${formatElapsedSeconds(goal.timeUsedSeconds)}. Tokens: ${tokens}.`;
}
