import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export const STATUS_KEY = "pi-goal";

interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

function formatFooterTokens(count: number): string {
  if (count < 1_000) return String(count);
  if (count < 10_000) return `${(count / 1_000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1_000)}k`;
  if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  return `${Math.round(count / 1_000_000)}M`;
}

function formatCwd(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const resolvedCwd = resolve(cwd);
  const resolvedHome = resolve(home);
  const rel = relative(resolvedHome, resolvedCwd);
  const insideHome = rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (!insideHome) return cwd;
  return rel === "" ? "~" : `~${sep}${rel}`;
}

function sanitizeStatusText(text: string): string {
  return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

function addUsage(totals: UsageTotals, usage: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } }): void {
  totals.input += usage.input ?? 0;
  totals.output += usage.output ?? 0;
  totals.cacheRead += usage.cacheRead ?? 0;
  totals.cacheWrite += usage.cacheWrite ?? 0;
  totals.cost += usage.cost?.total ?? 0;
}

export function renderInlineFooter(options: {
  ctx: ExtensionContext;
  theme: Theme;
  footerData: ReadonlyFooterDataProvider;
  goalBadge: string | undefined;
  width: number;
}): string[] {
  const { ctx, theme, footerData, goalBadge, width } = options;
  const { sessionManager } = ctx;
  const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let cacheHitRate: number | undefined;

  for (const entry of sessionManager.getEntries()) {
    if (entry.type === "message" && entry.message.role === "assistant") {
      const usage = entry.message.usage;
      addUsage(totals, usage);
      const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
      cacheHitRate = promptTokens > 0 ? (usage.cacheRead / promptTokens) * 100 : undefined;
    } else if (entry.type === "message" && entry.message.role === "toolResult" && "usage" in entry.message && entry.message.usage) {
      addUsage(totals, entry.message.usage as Parameters<typeof addUsage>[1]);
    } else if ((entry.type === "branch_summary" || entry.type === "compaction") && "usage" in entry && entry.usage) {
      addUsage(totals, entry.usage as Parameters<typeof addUsage>[1]);
    }
  }

  let pwd = formatCwd(sessionManager.getCwd(), process.env.HOME || process.env.USERPROFILE);
  const branch = footerData.getGitBranch();
  if (branch) pwd = `${pwd} (${branch})`;
  const sessionName = sessionManager.getSessionName();
  if (sessionName) pwd = `${pwd} • ${sessionName}`;

  const contextUsage = ctx.getContextUsage();
  const model = ctx.model;
  const contextWindow = contextUsage?.contextWindow ?? model?.contextWindow ?? 0;
  const contextPercentValue = contextUsage?.percent ?? 0;
  const contextPercent = contextUsage?.percent !== null && contextUsage?.percent !== undefined
    ? contextPercentValue.toFixed(1)
    : "?";

  const contextRaw = `${contextPercent}%/${formatFooterTokens(contextWindow)}`;
  const contextDisplay = contextPercentValue > 90
    ? theme.fg("error", contextRaw)
    : contextPercentValue > 70
      ? theme.fg("warning", contextRaw)
      : theme.fg("dim", contextRaw);

  const styledParts: string[] = [];
  if (totals.input) styledParts.push(theme.fg("dim", `↑${formatFooterTokens(totals.input)}`));
  if (totals.output) styledParts.push(theme.fg("dim", `↓${formatFooterTokens(totals.output)}`));
  if (totals.cacheRead) styledParts.push(theme.fg("dim", `R${formatFooterTokens(totals.cacheRead)}`));
  if (totals.cacheWrite) styledParts.push(theme.fg("dim", `W${formatFooterTokens(totals.cacheWrite)}`));
  if ((totals.cacheRead > 0 || totals.cacheWrite > 0) && cacheHitRate !== undefined) {
    styledParts.push(theme.fg("dim", `CH${cacheHitRate.toFixed(1)}%`));
  }
  if (totals.cost) styledParts.push(theme.fg("dim", `$${totals.cost.toFixed(3)}`));
  styledParts.push(contextDisplay);
  if (goalBadge) styledParts.push(`${theme.fg("dim", "•")} ${sanitizeStatusText(goalBadge)}`);
  for (const [key, text] of footerData.getExtensionStatuses()) {
    if (key === STATUS_KEY) continue;
    const clean = sanitizeStatusText(text);
    if (clean) styledParts.push(theme.fg("dim", `• ${clean}`));
  }

  let statsLeft = styledParts.join(" ");
  let statsLeftWidth = visibleWidth(statsLeft);
  if (statsLeftWidth > width) {
    statsLeft = truncateToWidth(statsLeft, width, theme.fg("dim", "..."));
    statsLeftWidth = visibleWidth(statsLeft);
  }

  const modelName = model?.id || "no-model";
  const minPadding = 2;
  let rightSide = modelName;
  if (model?.reasoning) {
    const thinking = ctx.thinkingLevel || "off";
    rightSide = thinking === "off" ? `${modelName} • thinking off` : `${modelName} • ${thinking}`;
  }
  if (footerData.getAvailableProviderCount() > 1 && model) {
    const withProvider = `(${model.provider}) ${rightSide}`;
    if (statsLeftWidth + minPadding + visibleWidth(withProvider) <= width) rightSide = withProvider;
  }

  const rightWidth = visibleWidth(rightSide);
  let statsLine: string;
  if (statsLeftWidth + minPadding + rightWidth <= width) {
    statsLine = statsLeft + " ".repeat(width - statsLeftWidth - rightWidth) + theme.fg("dim", rightSide);
  } else {
    const available = width - statsLeftWidth - minPadding;
    if (available > 0) {
      const truncatedRight = truncateToWidth(rightSide, available, "");
      const pad = Math.max(0, width - statsLeftWidth - visibleWidth(truncatedRight));
      statsLine = statsLeft + " ".repeat(pad) + theme.fg("dim", truncatedRight);
    } else {
      statsLine = statsLeft;
    }
  }

  const pwdLine = truncateToWidth(theme.fg("dim", pwd), width, theme.fg("dim", "..."));
  return [pwdLine, statsLine];
}
