import { contextBridge, ipcRenderer } from 'electron';

/**
 * The only bridge between web content and the main process. Exposes a single generic `invoke`
 * (validated in main against the IPC contract) and a state-change subscription. No Node APIs leak.
 */
const api = {
  invoke: (channel: string, input?: unknown) => ipcRenderer.invoke('sqc:invoke', channel, input),
  onStateChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('sqc:state-changed', listener);
    return () => ipcRenderer.removeListener('sqc:state-changed', listener);
  }
};

contextBridge.exposeInMainWorld('siquicrafts', api);
export type PreloadApi = typeof api;
