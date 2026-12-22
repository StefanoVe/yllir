import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { ToolContext, CockpitTool, ToolResult } from "./tools.js";
import { TOOL_LOCKS, ToolLocks } from "./tool-locks.js";

const INTERRUPTED = "Risposta interrotta: azione non eseguita";

export class TurnTokens {
  private contexts = new Map<string, ToolContext>();
  issue(context: ToolContext): string {
    const token = randomBytes(32).toString("base64url");
    this.contexts.set(token, context);
    return token;
  }
  revoke(token: string) {
    this.contexts.delete(token);
  }
  get(token: string) {
    return this.contexts.get(token);
  }
  close() {
    this.contexts.clear();
  }
}

export interface McpHandlerDeps {
  tokens: TurnTokens;
  tools: CockpitTool[];
  /** Shared by every endpoint of the server; one per handler when omitted. */
  locks?: ToolLocks;
}

const interrupted = (): ToolResult => ({
  content: [{ type: "text", text: INTERRUPTED }],
  isError: true,
});

export function mcpHandler(deps: McpHandlerDeps) {
  const locks = deps.locks ?? new ToolLocks();
  /** Runs one tool call under the lock of its class (research.md R4). */
  const callTool = (
    tool: CockpitTool,
    args: unknown,
    context: ToolContext,
    token: string,
  ): Promise<ToolResult> => {
    const stillValid = () => deps.tokens.get(token) !== undefined;
    const lockClass = TOOL_LOCKS[tool.name as keyof typeof TOOL_LOCKS] ?? "table";
    if (lockClass === "none") return tool.handler(args, context);
    if (lockClass === "table")
      return locks.table(context.sessionId, async () =>
        stillValid() ? tool.handler(args, context) : interrupted(),
      );
    // Sheet tools hold the campaign's sheet lock; their closing board step takes the table lock.
    const withTableLock = <T>(fn: () => Promise<T>): Promise<T> =>
      locks.table(context.sessionId, async () => {
        if (!stillValid()) throw new Error(INTERRUPTED);
        return fn();
      });
    // Derived, not spread: groupId and setGroupId keep reading and writing the original.
    const sheetContext = Object.create(context, {
      withTableLock: { value: withTableLock },
    }) as ToolContext;
    return locks.sheet(async () =>
      stillValid() ? tool.handler(args, sheetContext) : interrupted(),
    );
  };

  return async (request: Request): Promise<Response | null> => {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp/cockpit") return null;
    const host = request.headers.get("host")?.split(":")[0]?.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost")
      return Response.json({ error: "Host non consentito" }, { status: 403 });
    const authorization = request.headers.get("authorization") || "";
    const match = authorization.match(/^Bearer ([A-Za-z0-9_-]{40,})$/);
    const token = match ? match[1]! : "";
    const context = match ? deps.tokens.get(match[1]!) : undefined;
    if (!context)
      return Response.json(
        { error: "Token turno non valido" },
        { status: 401 },
      );

    const server = new McpServer({ name: "cockpit", version: "1.0.0" });
    for (const tool of deps.tools) {
      if (!context.tools.includes(tool.name)) continue;
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: tool.inputSchema },
        async (args) => ({ ...(await callTool(tool, args, context, token)) }),
      );
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      enableDnsRebindingProtection: false,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      await server.close();
      return response;
    } catch (error) {
      await server.close().catch(() => {});
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 400 },
      );
    }
  };
}
