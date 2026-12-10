import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentEndEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  assistantTokens, BLOCKED_THRESHOLD, canResume, createGoal, restoreGoal, STATE_ENTRY,
  validateObjective, type GoalStatus, type ThreadGoal, type ToolGoalStatus,
} from "./goal.ts";
import { renderGoalPrompt, STEERING_TYPE, type GoalPrompt } from "./prompts.ts";
import { GoalIndicator } from "./ui.ts";

interface Turn {
  goal?: ThreadGoal;
  message?: AssistantMessage;
  charged: boolean;
  rateLimited: boolean;
}

type AgentMessage = AgentEndEvent["messages"][number];

export class GoalRuntime {
  private goal: ThreadGoal | null = null;
  private running = false;
  private since?: number;
  private turn?: Turn;
  private auditTurns = 0;
  private countedAuditTurn = false;
  private readonly indicator = new GoalIndicator(() => this.view());
  lastResponse?: { message: AssistantMessage; rateLimited: boolean };

  constructor(private readonly pi: ExtensionAPI, private readonly now = Date.now) {}

  get current(): ThreadGoal | null {
    return this.goal;
  }

  view(): ThreadGoal | null {
    const goal = this.goal;
    return goal && this.since !== undefined
      ? { ...goal, timeUsedSeconds: this.activeTime(goal, this.now()) }
      : goal;
  }

  restore(ctx: ExtensionContext): void {
    this.resetRun();
    this.goal = restoreGoal(ctx.sessionManager.getBranch());
    this.refresh(ctx);
  }

  shutdown(ctx: ExtensionContext): void {
    try {
      this.account(ctx, this.turn?.message, false);
    } finally {
      this.resetRun();
      this.indicator.stop();
    }
  }

  replace(ctx: ExtensionContext, objective: string, budget: number | null): ThreadGoal {
    const goal = createGoal(objective, budget, this.now());
    this.account(ctx, this.turn?.message, false);
    this.save(ctx, goal);
    this.beginActiveGoal(ctx);
    return goal;
  }

  edit(ctx: ExtensionContext, objective: string): ThreadGoal {
    if (!this.goal) throw new Error("No goal to edit.");
    const updated = validateObjective(objective);
    if (updated === this.goal.objective) return this.goal;
    const goal = { ...this.goal, objective: updated, updatedAtMs: this.now() };
    this.save(ctx, goal);
    this.resetAudit();
    this.countAuditTurn();
    return goal;
  }

  clear(ctx: ExtensionContext): void {
    this.account(ctx, this.turn?.message, false);
    this.since = undefined;
    this.resetAudit();
    this.save(ctx, null);
  }

  pause(ctx: ExtensionContext): ThreadGoal {
    return this.stop(ctx, "paused");
  }

  resume(ctx: ExtensionContext): ThreadGoal {
    const goal = this.goal;
    if (!goal || !canResume(goal)) throw new Error("This goal cannot be resumed.");
    const active = { ...goal, status: "active", updatedAtMs: this.now() } as const;
    this.save(ctx, active);
    this.beginActiveGoal(ctx);
    return active;
  }

  update(ctx: ExtensionContext, status: ToolGoalStatus): ThreadGoal {
    if (!this.goal) throw new Error("No goal is currently set.");
    const startingGoal = this.turn?.goal;
    if (startingGoal && (startingGoal.goalId !== this.goal.goalId || startingGoal.objective !== this.goal.objective)) {
      throw new Error("The goal changed during this turn. Read the current goal with get_goal.");
    }
    this.account(ctx, this.turn?.message, status !== "complete");
    const goal = this.goal;
    if (goal.status === status || (goal.status === "budget_limited" && status !== "complete")) return goal;
    if (status !== "complete" && goal.status !== "active") throw new Error("The goal is not active.");
    if (status === "blocked" && this.auditTurns < BLOCKED_THRESHOLD) {
      throw new Error(`Blocking a goal requires the same blocker for at least ${BLOCKED_THRESHOLD} consecutive goal turns; only ${this.auditTurns} goal turn(s) have started in this audit.`);
    }
    return this.setStatus(ctx, status);
  }

  limitUsage(ctx: ExtensionContext): void {
    if (this.goal?.status === "active") this.stop(ctx, "usage_limited");
  }

  nextAuditTurn(): void {
    this.countedAuditTurn = false;
  }

  startRun(ctx: ExtensionContext): void {
    this.running = true;
    this.lastResponse = undefined;
    this.startTurn(ctx, this.now());
  }

  startTurn(ctx: ExtensionContext, timestamp: number): void {
    const goal = this.goal?.status === "active" ? this.goal : undefined;
    this.turn = { goal, charged: false, rateLimited: false };
    if (goal) this.since ??= timestamp;
    this.countAuditTurn();
    this.refresh(ctx);
  }

  noteResponseStatus(status: number): void {
    if (this.turn) this.turn.rateLimited = status === 429;
  }

  noteMessage(message: AgentMessage): void {
    if (message.role === "assistant" && this.turn) this.turn.message = message;
  }

  finishTurn(ctx: ExtensionContext, message?: AgentMessage, steerBudget = true): void {
    const assistant = this.turn?.message ?? (message?.role === "assistant" ? message : undefined);
    if (assistant) this.lastResponse = { message: assistant, rateLimited: this.turn?.rateLimited ?? false };
    this.account(ctx, assistant, steerBudget && assistant?.stopReason !== "error" && assistant?.stopReason !== "aborted");
    this.since = undefined;
    this.turn = undefined;
    this.refresh(ctx);
  }

  endRun(ctx: ExtensionContext, messages: readonly AgentMessage[]): void {
    if (this.turn) {
      const latest = messages.findLast((message) => message.role === "assistant");
      this.finishTurn(ctx, latest === this.lastResponse?.message ? undefined : latest);
    }
    this.running = false;
    this.refresh(ctx);
  }

  settle(ctx: ExtensionContext): void {
    if (this.turn) this.finishTurn(ctx, undefined, false);
    this.running = false;
    this.refresh(ctx);
  }

  steer(kind: GoalPrompt, goal: ThreadGoal): void {
    this.pi.sendMessage({ customType: STEERING_TYPE, content: renderGoalPrompt(kind, goal), display: false },
      { triggerTurn: true, deliverAs: "steer" });
  }

  informStopped(ctx: ExtensionContext, content: string): void {
    if (!ctx.isIdle()) {
      this.pi.sendMessage({ customType: STEERING_TYPE, content, display: false }, { triggerTurn: true, deliverAs: "steer" });
    }
  }

  private stop(ctx: ExtensionContext, status: "paused" | "usage_limited"): ThreadGoal {
    if (!this.goal) throw new Error("No goal is currently set.");
    if (this.goal.status !== "active") return this.goal;
    this.account(ctx, this.turn?.message, status === "paused");
    return this.goal.status === "active" ? this.setStatus(ctx, status) : this.goal;
  }

  private setStatus(ctx: ExtensionContext, status: GoalStatus): ThreadGoal {
    const goal = { ...this.goal!, status, updatedAtMs: this.now() };
    this.since = undefined;
    this.save(ctx, goal);
    return goal;
  }

  private account(ctx: ExtensionContext, message: AssistantMessage | undefined, steerBudget: boolean): void {
    const goal = this.goal;
    if (!goal) return;
    const now = this.now();
    const timeUsedSeconds = this.activeTime(goal, now);
    if (this.since !== undefined) this.since = Math.max(now, this.since);
    let tokensUsed = goal.tokensUsed;
    if (message && this.turn?.goal?.goalId === goal.goalId && !this.turn.charged) {
      tokensUsed += assistantTokens(message);
      this.turn.charged = true;
    }
    const limited = (goal.status === "active" || goal.status === "paused") &&
      goal.tokenBudget !== null && tokensUsed >= goal.tokenBudget;
    const status = limited ? "budget_limited" : goal.status;
    if (timeUsedSeconds === goal.timeUsedSeconds && tokensUsed === goal.tokensUsed && status === goal.status) return;
    if (limited) this.since = undefined;
    const updated = { ...goal, timeUsedSeconds, tokensUsed, status, updatedAtMs: now };
    this.save(ctx, updated);
    if (limited && steerBudget && !ctx.isIdle() && !ctx.signal?.aborted) this.steer("budget_limit", updated);
  }

  private activeTime(goal: ThreadGoal, now: number): number {
    if (this.since === undefined) return goal.timeUsedSeconds;
    return (Math.round(goal.timeUsedSeconds * 1_000) + Math.max(0, now - this.since)) / 1_000;
  }

  private save(ctx: ExtensionContext, goal: ThreadGoal | null): void {
    this.pi.appendEntry(STATE_ENTRY, { goal });
    this.goal = goal;
    this.refresh(ctx);
  }

  private refresh(ctx: ExtensionContext): void {
    this.indicator.update(ctx, this.running);
  }

  private beginActiveGoal(ctx: ExtensionContext): void {
    this.since = this.running && this.turn ? this.now() : undefined;
    this.resetAudit();
    this.countAuditTurn();
    this.refresh(ctx);
  }

  private countAuditTurn(): void {
    if (!this.running || this.countedAuditTurn || this.goal?.status !== "active") return;
    this.auditTurns++;
    this.countedAuditTurn = true;
  }

  private resetAudit(): void {
    this.auditTurns = 0;
    this.nextAuditTurn();
  }

  private resetRun(): void {
    this.running = false;
    this.turn = undefined;
    this.since = undefined;
    this.lastResponse = undefined;
    this.resetAudit();
  }
}
