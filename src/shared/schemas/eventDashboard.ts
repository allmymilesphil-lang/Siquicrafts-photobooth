import { z } from 'zod';
import { idSchema } from './common';
import type { EventStatus } from './event';

/** One event in numbers. Only sessions photographed at this event count; demo sessions and test prints do not. */
export interface EventDashboard {
  event: { id: string; name: string; status: EventStatus; eventDate: string; isLive: boolean; printsIncluded: boolean };
  sessions: { completed: number; abandoned: number; inProgress: number };
  prints: {
    /** Prints and sheets sent to a printer. */
    copies: number;
    sheets: number;
    /** Print jobs. */
    waiting: number;
    failed: number;
    /** Completed sessions with photos on this booth that were never sent to print. */
    notPrinted: number;
  };
  layouts: Array<{ name: string; sessions: number; prints: number }>;
}

export const eventJobsSchema = z.object({
  id: idSchema,
  status: z.enum(['all', 'waiting', 'failed']).default('all'),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0)
});
export type EventJobsFilter = z.infer<typeof eventJobsSchema>;
