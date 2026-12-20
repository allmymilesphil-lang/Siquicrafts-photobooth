/** Error shape returned across the IPC boundary. Never contains stack traces or file paths. */
export interface AppErrorPayload {
  code: AppErrorCode;
  message: string;
  fields?: Record<string, string>;
}

export type AppErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_AVAILABLE'
  | 'INTERNAL';

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly fields?: Record<string, string>
  ) {
    super(message);
    this.name = 'AppError';
  }
  toPayload(): AppErrorPayload {
    return { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) };
  }
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppErrorPayload };
