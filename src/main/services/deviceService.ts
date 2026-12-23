import type { CameraReport, CameraStatus, DisplayInfo } from '@shared/schemas/session';
import type { SettingsService } from './settingsService';

/**
 * Booth hardware status. The webcam is opened by the renderer (browser media APIs), so the main process only
 * knows what the admin camera test or the kiosk last reported. Nothing here is assumed or simulated.
 */
export class DeviceService {
  private lastCamera: (CameraReport & { at: string; source: 'admin' | 'kiosk' }) | null = null;

  constructor(private settings: SettingsService) {}

  reportCamera(r: CameraReport, source: 'admin' | 'kiosk'): void {
    this.lastCamera = { ...r, at: new Date().toISOString(), source };
  }

  cameraStatus(): CameraStatus {
    const hw = this.settings.get('hardware');
    const chosen = hw.cameraLabel || 'System default camera';
    if (!this.lastCamera) {
      return { state: 'not_configured', label: chosen, detail: 'Not tested since the app started. Open Devices to test the camera.', checkedAt: null };
    }
    const c = this.lastCamera;
    const where = c.source === 'kiosk' ? 'booth screen' : 'Devices test';
    if (c.ok) {
      const size = c.width && c.height ? ` at ${c.width}×${c.height}` : '';
      return { state: 'connected', label: c.label || chosen, detail: `Webcam working${size} (${where})`, checkedAt: c.at };
    }
    return { state: 'disconnected', label: c.label || chosen, detail: c.error || `Camera could not be opened (${where})`, checkedAt: c.at };
  }
}

/**
 * Picks the screen for the customer kiosk. 'auto' prefers an external screen (e.g. the touchscreen monitor
 * next to a laptop), then the primary screen. A chosen screen that is not connected falls back to primary.
 */
export function chooseKioskDisplay(displays: DisplayInfo[], setting: 'auto' | 'primary' | number): { displayId: number; reason: string } {
  const primary = displays.find((d) => d.primary) ?? displays[0];
  if (!primary) return { displayId: -1, reason: 'No screen detected' };
  if (typeof setting === 'number') {
    const d = displays.find((x) => x.id === setting);
    if (d) return { displayId: d.id, reason: `Chosen screen: ${d.label || 'screen'}` };
    return { displayId: primary.id, reason: 'The chosen screen is not connected, so the main screen is used' };
  }
  if (setting === 'auto') {
    const external = displays.filter((d) => !d.internal && !d.primary);
    const touch = external.find((d) => d.touch === 'available');
    const pick = touch ?? external[0];
    if (pick) return { displayId: pick.id, reason: `Automatic: external screen ${pick.label || ''}`.trim() };
    return { displayId: primary.id, reason: 'Automatic: no second screen connected, so the main screen is used' };
  }
  return { displayId: primary.id, reason: 'Main screen' };
}

/**
 * The screen for the admin window while the customer screen is open: another screen than the booth's (the MacBook's own
 * screen first). Null when there is no other screen, or when the booth is not on the screen it belongs on (its
 * touchscreen was unplugged): the admin then stays hidden, so guests never see it.
 */
export function chooseAdminDisplay(displays: DisplayInfo[], kioskDisplayId: number, setting: 'auto' | 'primary' | number): number | null {
  if (chooseKioskDisplay(displays, setting).displayId !== kioskDisplayId) return null;
  const others = displays.filter((d) => d.id !== kioskDisplayId);
  return (others.find((d) => d.internal) ?? others.find((d) => d.primary) ?? others[0])?.id ?? null;
}
