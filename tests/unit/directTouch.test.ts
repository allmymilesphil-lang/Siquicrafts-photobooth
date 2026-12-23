import { describe, expect, it } from 'vitest';
import { parseLine, queueTouch, type Touch } from '../../src/main/touch/directTouch';

describe('touchscreen reader', () => {
  it('understands what the reader prints and ignores anything else', () => {
    expect(parseLine('down 0.50000 0.25000')).toEqual({ kind: 'down', x: 0.5, y: 0.25 });
    expect(parseLine('up 0.00000 1.00000')).toEqual({ kind: 'up', x: 0, y: 1 });
    expect(parseLine('open')).toEqual({ status: 'working' });
    expect(parseLine('gone')).toEqual({ status: 'not-found' });
    expect(parseLine('busy 0xe00002c5')).toEqual({ status: 'busy' });
    expect(parseLine('access denied')).toEqual({ status: 'no-permission' });
    for (const bad of ['', 'down', 'down 0.5', 'down a b', 'move 1.5 0.2', 'move -1 0', 'hello']) expect(parseLine(bad)).toBeNull();
  });

  it('keeps every press and lift, and only the newest position in between', () => {
    const q: Touch[] = [];
    const t = (kind: Touch['kind'], x: number) => queueTouch(q, { kind, x, y: 0 });
    t('down', 0.1);
    t('move', 0.2);
    t('move', 0.3);
    t('up', 0.3);
    t('down', 0.9);
    t('up', 0.9);
    expect(q.map((x) => `${x.kind} ${x.x}`)).toEqual(['down 0.1', 'move 0.3', 'up 0.3', 'down 0.9', 'up 0.9']);
  });
});
