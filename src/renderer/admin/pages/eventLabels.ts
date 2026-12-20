import type { EventType } from '@shared/schemas/event';

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  wedding: 'Wedding',
  birthday: 'Birthday',
  corporate: 'Corporate',
  festival: 'Festival',
  private: 'Private event',
  other: 'Other'
};
