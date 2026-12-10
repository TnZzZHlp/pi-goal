import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONTINUATION_TYPE, renderGoalObjectiveSection, renderGoalPrompt } from "./prompts.ts";
import type { GoalRuntime } from "./runtime.ts";
import { notify } from "./ui.ts";

const usageLimitError = /(?:^|[^a-z0-9])(?:429|(?:rate|usage|quota)[\s_-]*limit(?:ed|s)?|insufficient[\s_-]*quota|(?:quota|credits?)[\s_-]+(?:exceeded|exhausted)|too many requests|out of credits|resource_exhausted)(?=$|[^a-z0-9])/i;

export function registerGoalLifecycle(pi: ExtensionAPI, runtime: GoalRuntime): void {
  pi.on("session_start", (_event, ctx) => runtime.restore(ctx));
  pi.on("session_tree", (_event, ctx) => runtime.restore(ctx));
  pi.on("session_shutdown", (_event, ctx) => runtime.shutdown(ctx));

  pi.on("before_agent_start", (event) => {
    runtime.nextAuditTurn();
    const sections = event.systemPromptOptions.sections;
    const goal = runtime.current;
    if (goal?.status === "active") sections.goal_objective = renderGoalObjectiveSection(goal);
    else delete sections.goal_objective;
  });
  pi.on("agent_start", (_event, ctx) => runtime.startRun(ctx));
  pi.on("turn_start", (event, ctx) => runtime.startTurn(ctx, event.timestamp));
  pi.on("after_provider_response", (event) => runtime.noteResponseStatus(event.status));
  pi.on("message_end", (event) => runtime.noteMessage(event.message));
  pi.on("turn_end", (event, ctx) => runtime.finishTurn(ctx, event.message, event.outcome === "completed"));
  pi.on("agent_end", (event, ctx) => runtime.endRun(ctx, event.messages));

  pi.on("agent_before_settle", (event, ctx) => {
    runtime.settle(ctx);
    const goal = runtime.current;
    if (goal?.status !== "active" || event.outcome === "aborted" || ctx.signal?.aborted) return;
    const response = runtime.lastResponse;
    const message = response?.message ?? (event.outcome === "error"
      ? event.context.contextMessages.findLast((message) => message.role === "assistant")
      : undefined);
    if (message?.stopReason === "aborted") return;
    if (event.outcome === "error" || message?.stopReason === "error") {
      if (response?.rateLimited || usageLimitError.test(message?.errorMessage ?? "")) {
        runtime.limitUsage(ctx);
      }
      return;
    }
    runtime.nextAuditTurn();
    return {
      entries: [...event.entries, {
        type: "custom_message",
        customType: CONTINUATION_TYPE,
        content: renderGoalPrompt("continuation", goal),
        display: false,
      }],
      continue: true,
    };
  });

  pi.on("agent_settled", (event, ctx) => {
    runtime.settle(ctx);
    runtime.nextAuditTurn();
    if (event.aborted && runtime.current?.status === "active") {
      if (runtime.pause(ctx).status === "paused") notify(ctx, "Goal paused after interrupt. Use /goal resume to continue.");
    }
  });
}
