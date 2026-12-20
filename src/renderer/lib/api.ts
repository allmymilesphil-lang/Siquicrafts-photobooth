import { useCallback, useEffect, useRef, useState } from 'react';
import type { IpcChannel, IpcInput, IpcOutput } from '@shared/ipc/contract';
import type { AppErrorPayload, IpcResult } from '@shared/util/result';

declare global {
  interface Window {
    siquicrafts?: {
      invoke: (channel: string, input?: unknown) => Promise<IpcResult<unknown>>;
      onStateChanged: (cb: () => void) => () => void;
    };
  }
}

export class ApiError extends Error {
  constructor(public readonly payload: AppErrorPayload) {
    super(payload.message);
  }
  get fields(): Record<string, string> {
    return this.payload.fields ?? {};
  }
}

function bridge() {
  if (!window.siquicrafts) {
    throw new ApiError({ code: 'NOT_AVAILABLE', message: 'Open SiquiCrafts Photo Booth from the desktop app.' });
  }
  return window.siquicrafts;
}

/** Typed call into the main process. Throws ApiError with field messages on failure. */
export async function api<C extends IpcChannel>(channel: C, ...input: undefined extends IpcInput<C> ? [IpcInput<C>?] : [IpcInput<C>]): Promise<IpcOutput<C>> {
  const res = await bridge().invoke(channel, input[0]);
  if (!res.ok) throw new ApiError(res.error);
  return res.data as IpcOutput<C>;
}

export function onStateChanged(cb: () => void): () => void {
  return window.siquicrafts?.onStateChanged(cb) ?? (() => {});
}

/** Loads data from a channel and reloads when the main process reports a state change. */
export function useApi<C extends IpcChannel>(channel: C, input?: IpcInput<C>, opts: { pollMs?: number } = {}) {
  const [data, setData] = useState<IpcOutput<C> | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(input ?? null);
  const inputRef = useRef(input);
  inputRef.current = input;

  const reload = useCallback(async () => {
    try {
      const d = await (api as (c: C, i?: unknown) => Promise<IpcOutput<C>>)(channel, inputRef.current);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError({ code: 'INTERNAL', message: String(e) }));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, key]);

  useEffect(() => {
    void reload();
    const off = onStateChanged(() => void reload());
    const t = opts.pollMs ? setInterval(() => void reload(), opts.pollMs) : undefined;
    return () => {
      off();
      if (t) clearInterval(t);
    };
  }, [reload, opts.pollMs]);

  return { data, error, loading, reload, setData };
}
