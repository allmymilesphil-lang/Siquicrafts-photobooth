import type { ConnectivityStatus, OverviewData } from '@shared/schemas/booth';
import { manilaDate, manilaDayRange } from '@shared/util/time';
import type { Repos } from './context';
import type { ModeService } from './modeService';
import type { DeviceService } from './deviceService';

export interface OverviewDeps {
  isKioskOpen: () => boolean;
  connectivity: () => ConnectivityStatus;
  devices: DeviceService;
}

/** Builds the admin Overview strictly from stored data and live checks. */
export class OverviewService {
  constructor(private repos: Repos, private mode: ModeService, private deps: OverviewDeps) {}

  get(): OverviewData {
    const date = manilaDate();
    const { start, end } = manilaDayRange(date);
    return {
      operating: this.mode.get(),
      kioskOpen: this.deps.isKioskOpen(),
      today: {
        date,
        completedSessions: this.repos.stats.completedSessionsBetween(start, end),
        printJobs: this.repos.stats.printJobsBetween(start, end)
      },
      pendingUploads: this.repos.outbox.countOpen('upload'),
      // Camera status is what the last real test or kiosk session reported. Printer drivers arrive in Phase 4.
      camera: (() => {
        const c = this.deps.devices.cameraStatus();
        return { state: c.state, detail: `${c.label}: ${c.detail}` };
      })(),
      printer: { state: 'not_configured', detail: 'Printer setup arrives in Phase 4' },
      internet: this.deps.connectivity(),
      recentSessions: this.repos.stats.recentSessions(8),
      upcomingEvents: this.repos.events.upcoming(date, 5)
    };
  }
}
