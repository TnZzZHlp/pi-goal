import { randomUUID } from "node:crypto";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const STATE_ENTRY = "pi-goal-state";
export const BLOCKED_THRESHOLD = 3;
const statuses = ["active", "paused", "blocked", "usage_limited", "budget_limited", "complete"] as const;
export const toolStatuses = ["complete", "blocked", "paused"] as const;
export type GoalStatus = (typeof statuses)[number];
export type ToolGoalStatus = (typeof toolStatuses)[number];

export interface ThreadGoal {
  readonly goalId: string;
  readonly objective: string;
  readonly status: GoalStatus;
  readonly tokenBudget: number | null;
  readonly tokensUsed: number;
  readonly timeUsedSeconds: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export function createGoal(objective: string, tokenBudget: number | null, now: number): ThreadGoal {
  if (tokenBudget !== null && !isTokenBudget(tokenBudget)) throw new Error("Token budget must be a positive safe integer.");
  return {
    goalId: randomUUID(),
    objective: validateObjective(objective),
    status: "active",
    tokenBudget,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export function validateObjective(objective: string): string {
  const trimmed = objective.trim();
  if (!trimmed) throw new Error("Goal objective must not be empty.");
  return trimmed;
}

export function parseTokenBudget(text: string): number | null {
  const match = /^(\d*)(?:\.(\d+))?([km])?$/i.exec(text.trim());
  if (!match || !(match[1] || match[2])) return null;
  const [, whole, fraction = "", suffix] = match;
  const places = suffix?.toLowerCase() === "m" ? 6 : suffix ? 3 : 0;
  if (/[1-9]/.test(fraction.slice(places))) return null;
  const tokens = Number(whole + fraction.slice(0, places).padEnd(places, "0"));
  return isTokenBudget(tokens) ? tokens : null;
}

export function remainingTokens(goal: ThreadGoal | null): number | null {
  return goal && goal.tokenBudget !== null ? Math.max(0, goal.tokenBudget - goal.tokensUsed) : null;
}

export function assistantTokens(message: AssistantMessage): number {
  const usage = message.usage;
  return usage?.totalTokens ?? ((usage?.input ?? 0) + (usage?.output ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0));
}

export function canResume(goal: ThreadGoal): boolean {
  return goal.status === "paused" || goal.status === "blocked" || goal.status === "usage_limited";
}

export function restoreGoal(branch: readonly SessionEntry[]): ThreadGoal | null {
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== STATE_ENTRY) continue;
    const goal = (entry.data as { goal?: unknown } | null)?.goal;
    if (goal === null) return null;
    if (isGoal(goal)) return goal;
  }
  return null;
}

function isTokenBudget(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isGoal(value: unknown): value is ThreadGoal {
  if (!value || typeof value !== "object") return false;
  const g = value as Partial<ThreadGoal>;
  return typeof g.goalId === "string" && typeof g.objective === "string" && !!g.objective.trim() &&
    g.status !== undefined && statuses.includes(g.status) && (g.tokenBudget === null || isTokenBudget(g.tokenBudget)) &&
    [g.tokensUsed, g.timeUsedSeconds, g.createdAtMs, g.updatedAtMs].every(
      (n) => typeof n === "number" && Number.isFinite(n) && n >= 0,
    );
}
