// Shared context of the server: campaign and framework folders, port, event bus and
// shutdown hooks. Created once per process by index.ts. Owner: server skeleton.
import path from 'node:path';
import type { Turn } from '../../shared/src/types.js';
import { Bus } from './bus.js';
import type { ChatService } from './chat/index.js';
import { Presence } from './presence.js';

/** The bus also remembers which chat turns are queued or running, from their `turn` events. */
class TurnTrackingBus extends Bus {
  private readonly open = new Set<string>();
  private readonly turnListeners: Array<(turn: Turn) => void> = [];

  override publish(...args: Parameters<Bus['publish']>): number {
    const [event, data] = args;
    if (event === 'turn') {
      const turn = data as unknown as Turn;
      if (turn.state === 'queued' || turn.state === 'running') this.open.add(turn.id);
      else this.open.delete(turn.id);
    }
    const id = super.publish(...args);
    if (event === 'turn') {
      for (const listener of [...this.turnListeners]) listener(data as unknown as Turn);
    }
    return id;
  }

  /** Calls the listener for every chat turn event, after the event is published. */
  onTurn(listener: (turn: Turn) => void): void {
    this.turnListeners.push(listener);
  }

  hasOpenTurn(): boolean {
    return this.open.size > 0;
  }
}

export interface AgentStatus {
  available: boolean;
  reason?: string;
}

export interface Ctx {
  campaignRoot: string;
  frameworkRoot: string;
  port: number;
  bus: Bus;
  /** Open browser windows, from their presence beats. */
  presence: Presence;
  log(msg: string): void;
  state: { dir: string };
  /** Whether the agent can run; the reason is plain language in the campaign language. */
  agentStatus(): AgentStatus;
  /** Whether a chat turn is queued or running (the turn runner publishes every change on the bus). */
  chatTurnOpen(): boolean;
  /** Calls the listener for every chat turn event (queued, running, done, error, cancelled). */
  onTurn(listener: (turn: Turn) => void): void;
  /** The chat service of the campaign (its store and turn runner), set when the chat routes are registered; null before. */
  chat: ChatService | null;
  /** Cancels the running and queued cockpit (live table) turns; set by app.ts when the cockpit exists, unset before. */
  cancelCockpitTurns?: () => Promise<void> | void;
  /** Asks the process to shut down gracefully (used by POST /api/shutdown). */
  requestShutdown(): void;
  /** Registers a cleanup that runs once at shutdown, last registered first. */
  onClose(fn: () => void | Promise<void>): void;
  /** Runs the registered cleanups. Errors are logged, never thrown. */
  closeAll(): Promise<void>;
}

export interface CreateCtxOptions {
  campaignRoot: string;
  frameworkRoot: string;
  port: number;
  log?: (msg: string) => void;
  agentStatus?: () => AgentStatus;
  requestShutdown?: () => void;
}

export function createCtx(opts: CreateCtxOptions): Ctx {
  const log = opts.log ?? ((msg: string) => process.stderr.write(`${msg}\n`));
  const closers: Array<() => void | Promise<void>> = [];
  const bus = new TurnTrackingBus();
  return {
    campaignRoot: opts.campaignRoot,
    frameworkRoot: opts.frameworkRoot,
    port: opts.port,
    bus,
    presence: new Presence(),
    log,
    state: { dir: path.join(opts.campaignRoot, '.campaign', 'state', 'master-screen') },
    agentStatus: opts.agentStatus ?? (() => ({ available: false, reason: 'Not configured' })),
    chatTurnOpen: () => bus.hasOpenTurn(),
    onTurn: (listener) => bus.onTurn(listener),
    chat: null,
    requestShutdown: opts.requestShutdown ?? (() => {}),
    onClose(fn) {
      closers.push(fn);
    },
    async closeAll() {
      while (closers.length > 0) {
        const fn = closers.pop();
        try {
          await fn?.();
        } catch (err) {
          log(`cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
  };
}
