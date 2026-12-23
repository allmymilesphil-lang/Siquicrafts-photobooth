import { closeSync, fsyncSync, openSync, renameSync, writeSync } from 'node:fs';

/**
 * Writes a file so that it survives a power cut: the bytes reach the disk under a temporary name first, then the
 * file gets its real name. A half-written photo can never look like a finished one.
 */
export function writeDurable(path: string, data: Uint8Array): void {
  const tmp = `${path}.part`;
  const fd = openSync(tmp, 'w');
  try {
    let at = 0;
    while (at < data.length) at += writeSync(fd, data, at, data.length - at);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}
