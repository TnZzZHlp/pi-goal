import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { formatGoalUsageSummary } from "./format.ts";
import { canResume, parseTokenBudget, type ThreadGoal } from "./goal.ts";
import type { GoalRuntime } from "./runtime.ts";
import { notify } from "./ui.ts";

const usage = "Usage: /goal [<objective>|clear|edit|pause|resume]";
const noGoal = "No goal is currently set.";
const subcommands = ["clear", "edit", "pause", "resume"];

export function registerGoalCommand(pi: ExtensionAPI, runtime: GoalRuntime): void {
  pi.registerCommand("goal", {
    description: "Set or view the goal for a long-running task",
    getArgumentCompletions(prefix) {
      const matches = subcommands.filter((value) => value.startsWith(prefix));
      return matches.length ? matches.map((value) => ({ value, label: value })) : null;
    },
    async handler(args, ctx) {
      const input = args.trim();
      if (!input) return show(ctx, runtime);
      if (input === "clear") return clear(ctx, runtime);
      if (input === "pause") return pause(ctx, runtime);
      if (input === "resume") return resume(ctx, runtime);
      const editArgs = /^edit(?:\s+([\s\S]*))?$/.exec(input);
      if (editArgs) return edit(ctx, runtime, editArgs[1]);
      return replace(ctx, runtime, input);
    },
  });
}

async function show(ctx: ExtensionCommandContext, runtime: GoalRuntime): Promise<void> {
  const goal = runtime.view();
  if (!goal) return notify(ctx, `${usage}\n${noGoal}`);
  const summary = formatGoalUsageSummary(goal);
  if (!ctx.hasUI) return notify(ctx, summary);
  const options = ["Edit objective", "Clear goal", "Close"];
  if (goal.status === "active") options.unshift("Pause");
  else if (canResume(goal)) options.unshift("Resume");
  const choice = await ctx.ui.select(summary, options);
  if (!choice || choice === "Close" || !stillCurrent(ctx, runtime, goal)) return;
  if (choice === "Pause") pause(ctx, runtime);
  if (choice === "Resume") resume(ctx, runtime);
  if (choice === "Edit objective") await edit(ctx, runtime);
  if (choice === "Clear goal") await clear(ctx, runtime);
}

async function replace(ctx: ExtensionCommandContext, runtime: GoalRuntime, input: string): Promise<void> {
  let budget: number | null = null;
  let objective = input;
  if (/^--budget(?:\s|$)/.test(input)) {
    const [, amount, text] = /^--budget\s+(\S+)(?:\s+([\s\S]+))?$/.exec(input) ?? [];
    budget = amount ? parseTokenBudget(amount) : null;
    if (budget === null) return notify(ctx, "Use --budget <tokens> with a positive whole token count, such as 50k or 1.5m.", "warning");
    objective = text?.trim() ?? "";
  }
  if (!objective) return notify(ctx, `${usage}\nGoal objective must not be empty.`, "warning");
  const current = runtime.current;
  if (current && current.status !== "complete" && ctx.hasUI) {
    if (!(await ctx.ui.confirm("Replace goal?", current.objective)) || !stillCurrent(ctx, runtime, current)) return;
  }
  const goal = runtime.replace(ctx, objective, budget);
  notify(ctx, "Goal started.");
  runtime.steer("continuation", goal);
}

function pause(ctx: ExtensionCommandContext, runtime: GoalRuntime): void {
  const goal = runtime.current;
  if (!goal) return notify(ctx, noGoal);
  if (goal.status !== "active") return notify(ctx, "The goal is not active.");
  const updated = runtime.pause(ctx);
  if (updated.status === "budget_limited") return notify(ctx, "Goal reached its token budget.");
  runtime.informStopped(ctx, "The user paused the goal. Stop goal work until the user resumes it.");
  notify(ctx, "Goal paused.");
}

function resume(ctx: ExtensionCommandContext, runtime: GoalRuntime): void {
  const current = runtime.current;
  if (!current) return notify(ctx, noGoal);
  if (current.status === "active") return notify(ctx, "The goal is already active.");
  if (!canResume(current)) return notify(ctx, "This goal cannot be resumed. Set a new goal or clear it.");
  const goal = runtime.resume(ctx);
  notify(ctx, "Goal resumed.");
  if (ctx.isIdle()) runtime.steer("continuation", goal);
}

async function edit(ctx: ExtensionCommandContext, runtime: GoalRuntime, inline?: string): Promise<void> {
  const current = runtime.current;
  if (!current) return notify(ctx, "No goal to edit.");
  if (inline === undefined && !ctx.hasUI) return notify(ctx, "Usage: /goal edit <new objective>");
  const text = inline ?? await ctx.ui.editor("Edit goal objective", current.objective);
  if (text === undefined || !stillCurrent(ctx, runtime, current)) return;
  if (!text.trim()) return notify(ctx, "Goal objective must not be empty.", "warning");
  const goal = runtime.edit(ctx, text);
  if (goal.status === "active" && goal.objective !== current.objective && !ctx.isIdle()) {
    runtime.steer("objective_updated", goal);
  }
  notify(ctx, "Goal objective updated.");
}

async function clear(ctx: ExtensionCommandContext, runtime: GoalRuntime): Promise<void> {
  const current = runtime.current;
  if (!current) return notify(ctx, noGoal);
  if (current.status !== "complete" && ctx.hasUI) {
    if (!(await ctx.ui.confirm("Clear goal?", current.objective)) || !stillCurrent(ctx, runtime, current)) return;
  }
  runtime.clear(ctx);
  runtime.informStopped(ctx, "The user cleared the goal. Do not continue work on the cleared objective.");
  notify(ctx, "Goal cleared.");
}

function stillCurrent(ctx: ExtensionCommandContext, runtime: GoalRuntime, expected: ThreadGoal): boolean {
  if (runtime.current?.goalId === expected.goalId && runtime.current.objective === expected.objective) return true;
  notify(ctx, "The goal changed while the dialog was open. Run /goal again.", "warning");
  return false;
}
