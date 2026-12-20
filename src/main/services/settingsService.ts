import { DEFAULT_SETTINGS, SETTINGS_SCHEMAS, SETTINGS_SECTIONS, type SettingsMap, type SettingsSection } from '@shared/schemas/settings';
import { AppError } from '@shared/util/result';
import type { Actor, Repos } from './context';

export class SettingsService {
  constructor(private repos: Repos) {}

  /** Reads one section. Invalid or missing stored values fall back to defaults merged with what is valid. */
  get<K extends SettingsSection>(section: K): SettingsMap[K] {
    const raw = this.repos.settings.getRaw(section);
    const schema = SETTINGS_SCHEMAS[section];
    const merged = { ...(DEFAULT_SETTINGS[section] as object), ...((raw as object) ?? {}) };
    const parsed = schema.safeParse(merged);
    return (parsed.success ? parsed.data : DEFAULT_SETTINGS[section]) as SettingsMap[K];
  }

  getAll(): SettingsMap {
    return Object.fromEntries(SETTINGS_SECTIONS.map((s) => [s, this.get(s)])) as SettingsMap;
  }

  update<K extends SettingsSection>(section: K, value: unknown, actor: Actor): SettingsMap[K] {
    const parsed = SETTINGS_SCHEMAS[section].safeParse(value);
    if (!parsed.success) {
      throw new AppError('VALIDATION', 'Some settings are not valid', zodFields(parsed.error.issues));
    }
    this.repos.db.transaction(() => {
      this.repos.settings.put(section, parsed.data, actor.userId, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'settings.update', entityType: 'settings', entityId: section });
      this.repos.outbox.enqueue('settings', section, 'upsert');
    });
    return parsed.data as SettingsMap[K];
  }
}

export function zodFields(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.map(String).join('.') || '_';
    if (!out[key]) out[key] = i.message;
  }
  return out;
}
