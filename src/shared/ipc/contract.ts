import { z } from 'zod';
import type { AdminUser, AuthState, Permission } from '../schemas/auth';
import { changeKioskPinSchema, changePasswordSchema, createUserSchema, firstRunSetupSchema, loginSchema } from '../schemas/auth';
import type { KioskConfig, OperatingState, OverviewData } from '../schemas/booth';
import { kioskExitInputSchema, setModeInputSchema } from '../schemas/booth';
import { idSchema } from '../schemas/common';
import type { BoothEvent, EventListItem } from '../schemas/event';
import { EVENT_STATUSES, eventInputSchema, eventListFilterSchema } from '../schemas/event';
import { SETTINGS_SECTIONS, type SettingsMap, type SettingsSection } from '../schemas/settings';
import { ASSET_KINDS, type StoredAsset } from '../schemas/assets';

/**
 * Single source of truth for every call between the user interface and the Electron main process.
 * Every input is validated with its zod schema in the main process before any service runs.
 *
 * `audience` decides which window may call a channel:
 *  - 'public': any window (first-run setup, sign-in)
 *  - 'admin': only the admin window, with a signed-in admin holding `permission`
 *  - 'kiosk': only the customer kiosk window
 */
export interface ChannelDef<I extends z.ZodType, O> {
  input: I;
  audience: 'public' | 'admin' | 'kiosk';
  permission?: Permission;
  /** Type-only marker for the response type. */
  output: O;
}

const ch =
  <O>() =>
  <I extends z.ZodType>(input: I, audience: ChannelDef<I, O>['audience'], permission?: Permission): ChannelDef<I, O> => ({
    input,
    audience,
    permission,
    output: undefined as unknown as O
  });

const none = z.object({}).strict().optional();
const byId = z.object({ id: idSchema });

/** Settings values are validated per section by SettingsService using SETTINGS_SCHEMAS. */
const settingsUpdateSchema = z.object({
  section: z.enum(SETTINGS_SECTIONS as [SettingsSection, ...SettingsSection[]]),
  value: z.unknown()
});

export const IPC = {
  // Auth (public: needed before sign-in)
  'auth:state': ch<AuthState>()(none, 'public'),
  'auth:setup': ch<AuthState>()(firstRunSetupSchema, 'public'),
  'auth:login': ch<AuthState>()(loginSchema, 'public'),
  'auth:logout': ch<AuthState>()(none, 'public'),
  'auth:changePassword': ch<{ ok: true }>()(changePasswordSchema, 'admin', 'booth.view'),
  'auth:changeKioskPin': ch<{ ok: true }>()(changeKioskPinSchema, 'admin', 'settings.manage'),
  'users:list': ch<AdminUser[]>()(none, 'admin', 'users.manage'),
  'users:create': ch<AdminUser>()(createUserSchema, 'admin', 'users.manage'),
  'users:setActive': ch<AdminUser>()(z.object({ id: idSchema, active: z.boolean() }), 'admin', 'users.manage'),

  // Overview and operating mode
  'overview:get': ch<OverviewData>()(none, 'admin', 'booth.view'),
  'mode:get': ch<OperatingState>()(none, 'admin', 'booth.view'),
  'mode:set': ch<OperatingState>()(setModeInputSchema, 'admin', 'mode.change'),

  // Events
  'events:list': ch<EventListItem[]>()(eventListFilterSchema, 'admin', 'booth.view'),
  'events:get': ch<BoothEvent>()(byId, 'admin', 'booth.view'),
  'events:defaults': ch<BoothEvent>()(none, 'admin', 'events.manage'),
  'events:create': ch<BoothEvent>()(eventInputSchema, 'admin', 'events.manage'),
  // The event body is validated by EventService so field errors keep their plain names (e.g. 'name').
  'events:update': ch<BoothEvent>()(z.object({ id: idSchema, input: eventInputSchema.or(z.record(z.string(), z.unknown())) }), 'admin', 'events.manage'),
  'events:duplicate': ch<BoothEvent>()(byId, 'admin', 'events.manage'),
  'events:setStatus': ch<BoothEvent>()(z.object({ id: idSchema, status: z.enum(EVENT_STATUSES) }), 'admin', 'events.manage'),

  // Settings
  'settings:getAll': ch<SettingsMap>()(none, 'admin', 'booth.view'),
  'settings:update': ch<SettingsMap>()(settingsUpdateSchema, 'admin', 'settings.manage'),

  // Assets: import goes through a native file dialog in main; the renderer never sends file paths.
  'assets:importImage': ch<StoredAsset | null>()(z.object({ kind: z.enum(ASSET_KINDS) }), 'admin', 'events.manage'),
  'assets:get': ch<StoredAsset>()(byId, 'admin', 'booth.view'),

  // Booth window and system
  'booth:launch': ch<{ kioskOpen: boolean }>()(none, 'admin', 'booth.launch'),
  'system:info': ch<{ appVersion: string; dataDirectory: string; platform: string; electron: string; schemaVersion: number; boothId: string }>()(
    none,
    'admin',
    'booth.view'
  ),
  'system:openDataFolder': ch<{ ok: true }>()(none, 'admin', 'settings.manage'),

  // Kiosk (customer-facing window): display config only, plus the PIN-protected exit.
  'kiosk:config': ch<KioskConfig>()(none, 'kiosk'),
  'kiosk:exit': ch<{ ok: boolean }>()(kioskExitInputSchema, 'kiosk')
} as const;

export type IpcChannel = keyof typeof IPC;
export type IpcInput<C extends IpcChannel> = z.input<(typeof IPC)[C]['input']>;
export type IpcOutput<C extends IpcChannel> = (typeof IPC)[C]['output'];
export type SettingsUpdate = { [K in SettingsSection]: { section: K; value: SettingsMap[K] } }[SettingsSection];

/** Notifications pushed from main to renderer windows. */
export type PushEvent = 'state:changed';
