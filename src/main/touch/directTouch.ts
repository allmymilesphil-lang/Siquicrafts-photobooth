import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { WebContents } from 'electron';
import type { TouchStatus } from '@shared/schemas/session';

export interface Touch {
  kind: 'down' | 'move' | 'up';
  /** 0 to 1 from the top left corner of the touchscreen. */
  x: number;
  y: number;
}
type Line = Touch | { status: TouchStatus } | null;

/** One line printed by native/touch-reader.c. */
export function parseLine(line: string): Line {
  const [word, a, b] = line.trim().split(/\s+/);
  switch (word) {
    case 'down':
    case 'move':
    case 'up': {
      const [x, y] = [Number(a), Number(b)];
      return a && b && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { kind: word, x, y } : null;
    }
    case 'access':
      return { status: 'no-permission' };
    case 'ready':
    case 'gone':
      return { status: 'not-found' };
    case 'open':
      return { status: 'working' };
    case 'busy':
      return { status: 'busy' };
    default:
      return null;
  }
}

/** Adds a touch to the ones waiting to be sent. Only the newest position of a moving finger matters. */
export function queueTouch(queue: Touch[], t: Touch): void {
  if (t.kind === 'move' && queue.at(-1)?.kind === 'move') queue[queue.length - 1] = t;
  else queue.push(t);
}

const RETRY_MS = 3000;

/**
 * Touches for the booth window straight from the touchscreen, without the mouse pointer, so staff can use the Mac while a
 * guest taps. macOS turns a touchscreen into a second mouse for the one pointer it has; here a small reader takes the
 * touchscreen for itself and its touches go to the booth window as real touches, also while another window is in front.
 */
export class DirectTouch {
  private reader: ChildProcessWithoutNullStreams | null = null;
  private window: WebContents | null = null;
  private retry: NodeJS.Timeout | null = null;
  private queue: Touch[] = [];
  private sending = false;
  private finger = false;
  private current: TouchStatus = 'off';

  constructor(private readerPath: string, private onStatus: () => void) {}

  get status(): TouchStatus {
    return this.current;
  }

  /** Safe to call often: only a change does something. Null stops it and gives the touchscreen back to macOS. */
  use(window: WebContents | null): void {
    if (window === this.window) return;
    this.stop();
    this.window = window;
    if (window) this.start();
  }

  private set(s: TouchStatus) {
    if (s === this.current) return;
    this.current = s;
    this.onStatus();
  }

  private start() {
    this.retry = null;
    if (!existsSync(this.readerPath)) return this.set('not-built');
    const reader = spawn(this.readerPath, [], { stdio: 'pipe' });
    this.reader = reader;
    let again = false;
    const ended = () => {
      if (this.reader !== reader || again) return;
      again = true;
      this.reader = null;
      this.release();
      if (this.current !== 'no-permission' && this.current !== 'busy') this.set('not-found');
      this.retry = setTimeout(() => this.start(), RETRY_MS);
    };
    reader.on('error', ended);
    reader.on('exit', ended);
    reader.stdin.on('error', () => {});
    reader.stderr.resume();
    createInterface({ input: reader.stdout }).on('line', (text) => {
      if (this.reader !== reader) return;
      const line = parseLine(text);
      if (!line) return;
      if ('kind' in line) return this.push(line);
      // A touchscreen can show up as several devices. One that could be held is enough.
      if (line.status === 'busy' && this.current === 'working') return;
      this.set(line.status);
      // Another touch app has it: look again, in case staff close that app.
      if (line.status === 'busy') setTimeout(() => this.current === 'busy' && reader.kill(), RETRY_MS);
    });
  }

  private stop() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const reader = this.reader;
    this.reader = null;
    reader?.stdin.end();
    reader?.kill();
    this.queue = [];
    this.finger = false;
    if (this.window && !this.window.isDestroyed() && this.window.debugger.isAttached()) this.window.debugger.detach();
    this.window = null;
    this.current = 'off';
  }

  /** The reader ended while a finger was down: let go, so nothing stays pressed. */
  private release() {
    if (this.finger) this.push({ kind: 'up', x: 0, y: 0 });
  }

  private push(t: Touch) {
    if (t.kind === 'down') this.finger = true;
    else if (!this.finger) return;
    if (t.kind === 'up') this.finger = false;
    queueTouch(this.queue, t);
    void this.send();
  }

  private async send() {
    if (this.sending) return;
    this.sending = true;
    try {
      for (let t = this.queue.shift(); t; t = this.queue.shift()) {
        const wc = this.window;
        if (!wc || wc.isDestroyed()) return;
        try {
          if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
          const size = await this.viewport(wc);
          await wc.debugger.sendCommand('Input.dispatchTouchEvent', {
            type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[t.kind],
            touchPoints: t.kind === 'up' ? [] : [{ x: Math.min(size.width - 1, t.x * size.width), y: Math.min(size.height - 1, t.y * size.height), id: 1 }]
          });
        } catch (e) {
          console.error('A touch could not be passed to the booth screen', e);
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private async viewport(wc: WebContents): Promise<{ width: number; height: number }> {
    const m = (await wc.debugger.sendCommand('Page.getLayoutMetrics')) as { cssLayoutViewport: { clientWidth: number; clientHeight: number } };
    return { width: m.cssLayoutViewport.clientWidth, height: m.cssLayoutViewport.clientHeight };
  }
}
