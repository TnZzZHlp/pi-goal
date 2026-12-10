import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatGoalStatusIndicator } from "./format.ts";
import type { ThreadGoal } from "./goal.ts";

const STATUS_KEY = "pi-goal";

export function notify(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
  if (ctx.hasUI) ctx.ui.notify(text, level);
  else process.stderr.write(`${text}\n`);
}

export class GoalIndicator {
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly view: () => ThreadGoal | null) {}

  update(ctx: ExtensionContext, running: boolean): void {
    const show = () => {
      const goal = this.view();
      ctx.ui.setStatus(STATUS_KEY, goal ? formatGoalStatusIndicator(goal) : undefined);
    };
    if (ctx.hasUI) show();
    if (ctx.hasUI && running && this.view()?.status === "active") {
      this.timer ??= setInterval(show, 1_000).unref();
    } else {
      this.stop();
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
