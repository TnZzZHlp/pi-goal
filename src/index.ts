import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerGoalCommand } from "./command.ts";
import { registerGoalLifecycle } from "./lifecycle.ts";
import { GoalRuntime } from "./runtime.ts";
import { registerGoalTools } from "./tools.ts";

export default function piGoal(pi: ExtensionAPI): void {
  const runtime = new GoalRuntime(pi);
  registerGoalLifecycle(pi, runtime);
  registerGoalCommand(pi, runtime);
  registerGoalTools(pi, runtime);
}
