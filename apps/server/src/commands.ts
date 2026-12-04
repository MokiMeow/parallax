import type { CommandName, Context } from '@parallax/core';
import { orderBus, type OrderBus } from './bus.js';
import type { Execution, Repo } from './repo.js';
import { contextSchema, orderIdSchema, parseCommand } from './validation.js';
export type CommandExecutor = (orderId: string, command: CommandName, args: Record<string, unknown>, ctx: Context) => Promise<Execution>;
export type CommandLog = (line: Record<string, string | number | boolean>) => void;
export function createCommandExecutor(repo: Repo, bus: OrderBus, log: CommandLog = () => undefined): CommandExecutor {
  return async (orderId, command, args, ctx) => {
    orderIdSchema.parse(orderId);
    const parsed = parseCommand(command, args);
    const started = performance.now();
    const executed = await repo.execute(orderId, parsed, contextSchema.parse(ctx));
    if (!executed.replayed) bus.emit({ order: executed.order, inventory: executed.inventory });
    const audit = executed.order.audit.at(-1);
    log({ severity: 'INFO', event: 'command', orderId, command, ok: executed.result.ok, code: executed.result.code, revisionBefore: audit?.revisionBefore ?? executed.order.revision, revisionAfter: executed.order.revision, latencyMs: performance.now() - started, replayed: executed.replayed });
    return executed;
  };
}
let executor: CommandExecutor | undefined;
export function configureCommands(repo: Repo, log?: CommandLog): CommandExecutor { executor = createCommandExecutor(repo, orderBus, log); return executor; }
// Live relay hook: ctx must be constructed by the relay, never by model arguments.
export async function executeCommand(orderId: string, command: CommandName, args: Record<string, unknown>, ctx: Context): Promise<Execution> {
  if (!executor) throw new Error('Command executor is not configured.');
  return executor(orderId, command, args, ctx);
}
