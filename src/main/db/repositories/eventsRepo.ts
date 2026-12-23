import { OLD_EVENT_BOOTH, type BoothEvent, type EventInput, type EventListFilter, type EventListItem, type EventStatus } from '@shared/schemas/event';
import { EMPTY_EVENT_DETAILS } from '@shared/schemas/eventDesign';
import type { Db } from '../sqlite';

interface EventRow {
  id: string;
  name: string;
  event_type: BoothEvent['eventType'];
  event_date: string;
  location: string;
  organizer_name: string;
  organizer_contact: string;
  notes: string;
  status: EventStatus;
  details_json: string;
  booth_json: string;
  branding_json: string;
  session_config_json: string;
  qr_delivery_json: string;
  retention_json: string;
  schedule_json: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

function toEvent(r: EventRow): BoothEvent {
  return {
    id: r.id,
    name: r.name,
    eventType: r.event_type,
    eventDate: r.event_date,
    location: r.location,
    organizerName: r.organizer_name,
    organizerContact: r.organizer_contact,
    notes: r.notes,
    status: r.status,
    details: { ...EMPTY_EVENT_DETAILS, ...JSON.parse(r.details_json) },
    booth: { ...OLD_EVENT_BOOTH, ...JSON.parse(r.booth_json) },
    branding: JSON.parse(r.branding_json),
    sessionConfig: JSON.parse(r.session_config_json),
    qrDelivery: JSON.parse(r.qr_delivery_json),
    retention: JSON.parse(r.retention_json),
    schedule: JSON.parse(r.schedule_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    archivedAt: r.archived_at
  };
}

function params(input: EventInput) {
  return {
    name: input.name,
    event_type: input.eventType,
    event_date: input.eventDate,
    location: input.location,
    organizer_name: input.organizerName,
    organizer_contact: input.organizerContact,
    notes: input.notes,
    details_json: JSON.stringify(input.details),
    booth_json: JSON.stringify(input.booth),
    branding_json: JSON.stringify(input.branding),
    session_config_json: JSON.stringify(input.sessionConfig),
    qr_delivery_json: JSON.stringify(input.qrDelivery),
    retention_json: JSON.stringify(input.retention),
    schedule_json: JSON.stringify(input.schedule)
  };
}

export class EventsRepo {
  constructor(private db: Db) {}

  get(id: string): BoothEvent | undefined {
    const r = this.db.get<EventRow>('SELECT * FROM events WHERE id = ?', [id]);
    return r ? toEvent(r) : undefined;
  }

  list(filter: EventListFilter, liveEventId: string | null): EventListItem[] {
    const where: string[] = [];
    const p: Record<string, string> = {};
    if (filter.status !== 'all') {
      where.push('e.status = :status');
      p.status = filter.status;
    }
    if (filter.search) {
      where.push("(e.name LIKE :q ESCAPE '\\' OR e.location LIKE :q ESCAPE '\\' OR e.organizer_name LIKE :q ESCAPE '\\')");
      p.q = `%${filter.search.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    }
    const rows = this.db.all<EventRow & { session_count: number }>(
      `SELECT e.*, (SELECT COUNT(*) FROM sessions s WHERE s.event_id = e.id) AS session_count
       FROM events e ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY CASE e.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, e.event_date DESC, e.name`,
      p
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      eventType: r.event_type,
      eventDate: r.event_date,
      location: r.location,
      organizerName: r.organizer_name,
      status: r.status,
      isLive: r.id === liveEventId,
      sessionCount: Number(r.session_count),
      updatedAt: r.updated_at
    }));
  }

  insert(id: string, input: EventInput, status: EventStatus, at: string): void {
    this.db.run(
      `INSERT INTO events (id, name, event_type, event_date, location, organizer_name, organizer_contact, notes, status,
         details_json, booth_json, branding_json, session_config_json, qr_delivery_json, retention_json, schedule_json, created_at, updated_at)
       VALUES (:id, :name, :event_type, :event_date, :location, :organizer_name, :organizer_contact, :notes, :status,
         :details_json, :booth_json, :branding_json, :session_config_json, :qr_delivery_json, :retention_json, :schedule_json, :at, :at)`,
      { id, status, at, ...params(input) }
    );
  }

  update(id: string, input: EventInput, at: string): void {
    this.db.run(
      `UPDATE events SET name=:name, event_type=:event_type, event_date=:event_date, location=:location,
         organizer_name=:organizer_name, organizer_contact=:organizer_contact, notes=:notes,
         details_json=:details_json, booth_json=:booth_json, branding_json=:branding_json, session_config_json=:session_config_json, qr_delivery_json=:qr_delivery_json,
         retention_json=:retention_json, schedule_json=:schedule_json, updated_at=:at, sync_state='pending'
       WHERE id=:id`,
      { id, at, ...params(input) }
    );
  }

  setStatus(id: string, status: EventStatus, at: string): void {
    this.db.run(
      `UPDATE events SET status = ?, updated_at = ?, archived_at = CASE WHEN ? = 'archived' THEN ? ELSE NULL END, sync_state='pending' WHERE id = ?`,
      [status, at, status, at, id]
    );
  }

  nameExists(name: string): boolean {
    return !!this.db.get('SELECT 1 FROM events WHERE name = ? COLLATE NOCASE', [name]);
  }

  upcoming(fromDate: string, limit: number): Array<{ id: string; name: string; eventDate: string; status: string }> {
    return this.db
      .all<{ id: string; name: string; event_date: string; status: string }>(
        `SELECT id, name, event_date, status FROM events WHERE status != 'archived' AND event_date >= ? ORDER BY event_date LIMIT ?`,
        [fromDate, limit]
      )
      .map((r) => ({ id: r.id, name: r.name, eventDate: r.event_date, status: r.status }));
  }
}
