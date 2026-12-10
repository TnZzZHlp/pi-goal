import assert from "node:assert/strict";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  SessionManager, type AgentBeforeSettleEvent, type AgentBeforeSettleEventResult,
  type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext, type ExtensionToolContext,
  type NormalizedBuildSystemPromptOptions, type ToolDefinition, type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import install from "../src/index.ts";
import type { ThreadGoal } from "../src/goal.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
type Tool = ToolDefinition<any, { goal: ThreadGoal | null; remainingTokens: number | null; completionBudgetReport?: string | null }>;
type Sent = [Parameters<ExtensionAPI["sendMessage"]>[0], Parameters<ExtensionAPI["sendMessage"]>[1]];

export function assistant(tokens: number, stopReason: AssistantMessage["stopReason"] = "stop", errorMessage?: string): AssistantMessage {
  return {
    role: "assistant", api: "openai-responses", provider: "openai", model: "test", stopReason, errorMessage,
    timestamp: Date.now(), content: [],
    usage: { input: 0, output: tokens, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

export function harness() {
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  const commands = new Map<string, Command>();
  const tools = new Map<string, Tool>();
  const session = SessionManager.inMemory(process.cwd());
  const sent: Sent[] = [];
  const statuses: (string | undefined)[] = [];
  const notifications: string[] = [];
  const menus: { title: string; choices: string[] }[] = [];
  const confirmations: string[] = [];
  const ui = { confirm: true, select: undefined as string | undefined, editor: undefined as string | undefined };
  let idle = true;
  const mockContext = {
    hasUI: true,
    isIdle: () => idle,
    sessionManager: session,
    ui: {
      notify: (text: string) => { notifications.push(text); },
      setStatus: (_key: string, status: string | undefined) => { statuses.push(status); },
      confirm: async (title: string) => { confirmations.push(title); return ui.confirm; },
      select: async (title: string, choices: string[]) => { menus.push({ title, choices }); return ui.select; },
      editor: async () => ui.editor,
    },
    signal: undefined as AbortSignal | undefined,
  };
  const ctx = mockContext as unknown as ExtensionCommandContext;
  install({
    on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => { handlers.set(name, handler); },
    registerCommand: (name: string, command: Command) => { commands.set(name, command); },
    registerTool: (tool: Tool) => { tools.set(tool.name, tool); },
    appendEntry: (type: string, data: unknown) => { session.appendCustomEntry(type, data); },
    sendMessage: (...args: Sent) => { sent.push(args); },
  } as unknown as ExtensionAPI);

  function emit(name: string, data: object = {}) {
    const handler = handlers.get(name);
    assert.ok(handler, name);
    return handler({ type: name, ...data }, ctx);
  }

  function beforeStart() {
    const systemPromptOptions: NormalizedBuildSystemPromptOptions = {
      cwd: process.cwd(), sections: { other: "preserved" }, selectedTools: [], hiddenTools: [],
      toolSnippets: {}, toolGuidelines: {}, promptGuidelines: [], appendSystemPrompt: "", contextFiles: [], skills: [],
    };
    emit("before_agent_start", { messageType: "user", prompt: "Go", systemPromptOptions });
    return systemPromptOptions.sections;
  }

  function start() {
    idle = false;
    emit("agent_start");
    emit("turn_start", { turnIndex: 0, timestamp: Date.now() });
  }

  function boundary(outcome: AgentBeforeSettleEvent["outcome"] = "completed", entries: AgentBeforeSettleEvent["entries"] = []) {
    return { entries, outcome, continue: false, context: {
      contextEntries: [], contextMessages: [], llmMessages: [], pendingMessages: [], canContinue: false,
    } };
  }

  function endTurn(message: AssistantMessage) {
    const messageEntryId = session.appendMessage(message);
    const outcome = message.stopReason === "error" ? "error" : message.stopReason === "aborted" ? "aborted" : "completed";
    const event: TurnEndEvent = { ...boundary(outcome), type: "turn_end", message, messageEntryId, turnIndex: 0, toolResults: [], toolResultEntryIds: [] };
    emit("turn_end", event);
  }

  function beforeSettle(outcome?: AgentBeforeSettleEvent["outcome"], entries?: AgentBeforeSettleEvent["entries"]) {
    return emit("agent_before_settle", boundary(outcome, entries)) as AgentBeforeSettleEventResult | undefined;
  }

  function settle(aborted = false) {
    idle = true;
    emit("agent_settled", { aborted });
  }

  async function tool(name: string, args: object = {}) {
    const definition = tools.get(name);
    assert.ok(definition, name);
    const result = await definition.execute(`${name}-call`, args, undefined, undefined, ctx as unknown as ExtensionToolContext);
    assert.equal(result.content[0]?.type, "text");
    if (result.content[0].type === "text") assert.deepEqual(JSON.parse(result.content[0].text), result.details);
    return result.details;
  }

  async function goal(): Promise<ThreadGoal> {
    const { goal } = await tool("get_goal");
    assert.ok(goal);
    return goal;
  }

  const command = commands.get("goal");
  assert.ok(command);
  return { mockContext, session, ui, sent, statuses, notifications, confirmations, menus, command, tool, goal,
    emit, beforeStart, start, endTurn, beforeSettle, settle, run: (args: string) => command.handler(args, ctx) };
}
