import type { ConnectivityStatus, OverviewData } from '@shared/schemas/booth';
import { manilaDate, manilaDayRange } from '@shared/util/time';
import type { Repos } from './context';
import type { ModeService } from './modeService';

export interface OverviewDeps {
  isKioskOpen: () => boolean;
  connectivity: () => ConnectivityStatus;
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
      // Hardware drivers arrive in Phase 3 (camera) and Phase 4 (printer). Until then we report that honestly.
      camera: { state: 'not_configured', detail: 'Camera setup arrives in Phase 3' },
      printer: { state: 'not_configured', detail: 'Printer setup arrives in Phase 4' },
      internet: this.deps.connectivity(),
      recentSessions: this.repos.stats.recentSessions(8),
      upcomingEvents: this.repos.events.upcoming(date, 5)
    };
  }
}
