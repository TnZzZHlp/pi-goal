import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "@sinclair/typebox";
import { remainingTokens, toolStatuses, type ThreadGoal, type ToolGoalStatus } from "./goal.ts";
import type { GoalRuntime } from "./runtime.ts";

const createParameters = Type.Object({
  objective: Type.String({ minLength: 1, description: "The concrete objective to start pursuing." }),
  token_budget: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
}, { additionalProperties: false });

export function registerGoalTools(pi: ExtensionAPI, runtime: GoalRuntime): void {
  pi.registerTool({
    name: "get_goal",
    label: "Get goal",
    description: "Get the current goal for this thread, including status, elapsed time, token usage, and remaining token budget.",
    parameters: Type.Object({}, { additionalProperties: false }),
    async execute() {
      return result(runtime.view());
    },
  });

  pi.registerTool({
    name: "create_goal",
    label: "Create goal",
    description: "Create a goal only when explicitly requested by the user or system/developer instructions; do not infer goals from ordinary tasks. Set token_budget only when explicitly requested. Fails if an unfinished goal exists; may replace a complete goal.",
    parameters: createParameters,
    executionMode: "sequential",
    async execute(_id, params: Static<typeof createParameters>, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      if (runtime.current && runtime.current.status !== "complete") throw new Error("An unfinished goal already exists.");
      return result(runtime.replace(ctx, params.objective, params.token_budget ?? null));
    },
  });

  pi.registerTool({
    name: "update_goal",
    label: "Update goal",
    description: `Update the existing goal.
Set status to paused only at the user's explicit request to pause this goal, never on your own initiative. Ask if unclear; a later resume revokes that request. Report the returned status and stop goal work. Budget limits take precedence over pausing.
Set status to complete only when the objective has actually been achieved and verified and no required work remains. When marking a budgeted goal complete, report the final token usage from the tool result to the user.
Set status to blocked only when the same blocking condition has repeated for at least three consecutive goal turns, counting the original/user-triggered turn and any automatic continuations, and the agent cannot make meaningful progress without user input or an external-state change. When a blocked goal is resumed, start a fresh blocked audit. Once the threshold is met and you are at an impasse, mark it blocked. Difficulty, delay, or uncertainty alone is not a blocker.
Do not mark a goal complete merely because its budget is nearly exhausted or work is stopping. You cannot set active, budget_limited, or usage_limited; these changes are controlled by the user or system.`,
    parameters: Type.Object({ status: Type.String({ enum: [...toolStatuses] }) }, { additionalProperties: false }),
    executionMode: "sequential",
    async execute(_id, params: { status: string }, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      const status = toolStatuses.find((candidate) => candidate === params.status);
      if (!status) throw new Error("Goal status must be complete, blocked, or paused.");
      return result(runtime.update(ctx, status), status);
    },
  });
}

function result(goal: ThreadGoal | null, status?: ToolGoalStatus) {
  const remaining = remainingTokens(goal);
  const details = { goal, remainingTokens: remaining, ...(status ? {
    completionBudgetReport: status === "complete" && goal?.status === "complete" && goal.tokenBudget !== null
      ? `Goal achieved. Report final usage: ${goal.tokensUsed} / ${goal.tokenBudget} tokens (${remaining} remaining).`
      : null,
  } : {}) };
  return { content: [{ type: "text" as const, text: JSON.stringify(details) }], details };
}
