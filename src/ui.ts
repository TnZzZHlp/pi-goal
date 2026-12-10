import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ANIMATION_INTERVAL_MS, renderGoalBadge } from "./animation.ts";
import { renderInlineFooter, STATUS_KEY } from "./footer.ts";
import { formatGoalStatusIndicator } from "./format.ts";
import type { ThreadGoal } from "./goal.ts";

export function notify(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
  if (ctx.hasUI) ctx.ui.notify(text, level);
  else process.stderr.write(`${text}\n`);
}

export class GoalIndicator {
  private timer?: ReturnType<typeof setInterval>;
  private footerCtx?: ExtensionContext;
  private requestRender?: () => void;
  private running = false;
  private frame = 0;

  constructor(private readonly view: () => ThreadGoal | null) {}

  update(ctx: ExtensionContext, running: boolean): void {
    this.running = running;
    const goal = this.view();
    if (!ctx.hasUI) {
      this.stop();
      return;
    }

    if (this.canUseInlineFooter(ctx)) {
      ctx.ui.setStatus(STATUS_KEY, undefined);
      if (goal) {
        if (this.footerCtx !== ctx) this.installFooter(ctx);
        this.requestRender?.();
      } else if (this.footerCtx) {
        this.uninstallFooter(ctx);
      }
      if (running && goal?.status === "active") {
        this.timer ??= setInterval(() => {
          this.frame++;
          this.requestRender?.();
        }, ANIMATION_INTERVAL_MS).unref();
      } else {
        this.stopTimer();
      }
      return;
    }

    const show = () => {
      const current = this.view();
      ctx.ui.setStatus(STATUS_KEY, current ? formatGoalStatusIndicator(current) : undefined);
    };
    show();
    if (running && goal?.status === "active") {
      this.timer ??= setInterval(show, 1_000).unref();
    } else {
      this.stopTimer();
    }
  }

  stop(): void {
    this.stopTimer();
    this.running = false;
    this.footerCtx = undefined;
    this.requestRender = undefined;
  }

  private canUseInlineFooter(ctx: ExtensionContext): boolean {
    return ctx.mode === "tui" && typeof ctx.ui.setFooter === "function";
  }

  private installFooter(ctx: ExtensionContext): void {
    this.footerCtx = ctx;
    ctx.ui.setFooter((tui, theme, footerData) => {
      const render = () => tui.requestRender();
      this.requestRender = render;
      const unsubscribe = footerData.onBranchChange(render);
      return {
        dispose: () => {
          unsubscribe();
          if (this.requestRender === render) this.requestRender = undefined;
        },
        invalidate: () => {},
        render: (width: number) => {
          const current = this.view();
          return renderInlineFooter({
            ctx,
            theme,
            footerData,
            goalBadge: current
              ? renderGoalBadge({ goal: current, theme, running: this.running, frame: this.frame })
              : undefined,
            width,
          });
        },
      };
    });
  }

  private uninstallFooter(ctx: ExtensionContext): void {
    this.footerCtx = undefined;
    this.requestRender = undefined;
    ctx.ui.setFooter(undefined);
  }

  private stopTimer(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
