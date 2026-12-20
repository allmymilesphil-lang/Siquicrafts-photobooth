import type { z } from 'zod';
import { IPC, type IpcChannel, type IpcOutput } from '@shared/ipc/contract';
import { AppError, type IpcResult } from '@shared/util/result';
import { zodFields } from '../services/settingsService';
import type { AuthService } from '../services/authService';
import type { AdminUser } from '@shared/schemas/auth';

export type WindowRole = 'admin' | 'kiosk' | 'unknown';

export interface CallContext {
  windowRole: WindowRole;
  user: AdminUser | null;
}

export type Handlers = {
  [C in IpcChannel]: (input: z.output<(typeof IPC)[C]['input']>, ctx: CallContext) => IpcOutput<C> | Promise<IpcOutput<C>>;
};

/**
 * Validates and dispatches one IPC call. Pure function of its inputs so it can be unit tested
 * without Electron. Enforces: known channel, window audience, sign-in, role permission, input schema.
 */
export async function dispatch(
  channel: string,
  rawInput: unknown,
  windowRole: WindowRole,
  auth: AuthService,
  handlers: Handlers
): Promise<IpcResult<unknown>> {
  try {
    if (!Object.prototype.hasOwnProperty.call(IPC, channel)) throw new AppError('NOT_FOUND', 'Unknown action');
    const def = IPC[channel as IpcChannel];
    if (def.audience === 'admin' && windowRole !== 'admin') throw new AppError('FORBIDDEN', 'Not available here');
    if (def.audience === 'kiosk' && windowRole !== 'kiosk') throw new AppError('FORBIDDEN', 'Not available here');
    if (def.audience === 'public' && windowRole === 'kiosk') throw new AppError('FORBIDDEN', 'Not available here');
    if (def.permission) auth.require(def.permission);
    const parsed = def.input.safeParse(rawInput ?? undefined);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the highlighted fields', zodFields(parsed.error.issues));
    const handler = handlers[channel as IpcChannel] as (input: unknown, ctx: CallContext) => unknown;
    const data = await handler(parsed.data, { windowRole, user: auth.currentUser() });
    return { ok: true, data };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: err.toPayload() };
    console.error(`[ipc] ${channel} failed`, err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } };
  }
}
