import { eventJobsSchema, type EventDashboard } from '../schemas/eventDashboard';
import { z } from 'zod';
import { cloudConnectSchema, type CloudStatus, type DeliveryInfo, type KioskDelivery } from '../schemas/delivery';
import type { AdminUser, AuthState, Permission } from '../schemas/auth';
import { changeKioskPinSchema, changePasswordSchema, createUserSchema, firstRunSetupSchema, loginSchema } from '../schemas/auth';
import type { KioskConfig, OperatingState, OverviewData } from '../schemas/booth';
import { categoryIdSchema, importThemeArtSchema, type EventCategory, type EventTheme } from '../schemas/eventTheme';
import type { EventDesign } from '../schemas/eventDesign';
import { kioskExitAccountInputSchema, kioskExitInputSchema, setModeInputSchema } from '../schemas/booth';
import { idSchema } from '../schemas/common';
import type { BoothEvent, EventListItem } from '../schemas/event';
import { EVENT_STATUSES, eventInputSchema, eventListFilterSchema } from '../schemas/event';
import { SETTINGS_SECTIONS, type SettingsMap, type SettingsSection } from '../schemas/settings';
import { ASSET_KINDS, type StoredAsset } from '../schemas/assets';
import { stickerPackInputSchema, type StickerPack } from '../schemas/stickerPacks';
import { claimPassSchema, setInAppSchema, setOwnDesignsSchema, type CustomerAppStatus, type KioskPass } from '../schemas/customerApp';
import type { PrintFormat } from '../schemas/printFormat';
import { printOrderIdSchema, printOrderStatusSchema, type PrintOrdersInfo } from '../schemas/printOrders';
import {
  PARTIES,
  TEMPLATE_STATUSES,
  templateListFilterSchema,
  type TemplateCollection,
  type TemplateDetail,
  type TemplateSummary
} from '../schemas/template';
import { hardwareSettingsSchema } from '../schemas/settings';
import { backupOptionsSchema, type BackupPreview, type BackupStatus } from '../schemas/backup';
import { setPaperSchema, type PaperCount, type ReadyCheck } from '../schemas/ready';
import { PRODUCT_STATUSES, productInputSchema, type Product } from '../schemas/product';
import { PRINTER_MODELS, profileInputSchema, routesInputSchema, type PrintJob, type PrintRoute, type Printer, type SheetPreview, type SystemPrinter } from '../schemas/printing';
import {
  completeSessionSchema,
  changeDesignSchema,
  type PrintPlan,
  type GuestPrintState,
  reportCameraSchema,
  savePhotoSchema,
  saveProgressSchema,
  type InterruptedSession,
  type ResumedSession,
  sessionListSchema,
  markPaidSchema,
  type CreditInfo,
  startSessionSchema,
  kioskPayCreditsSchema,
  kioskPayStaffSchema,
  kioskTemplatesSchema,
  type KioskProduct,
  type DevicesInfo,
  type KioskTemplate,
  type SessionDetail,
  type SessionSummary,
  type StartedSession
} from '../schemas/session';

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
const pngData = z.string().max(40_000_000, 'Image is too large').regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Image data is not valid');
const byId = z.object({ id: idSchema });
const creditPayInput = z.object({ id: idSchema, payCode: z.string().min(1).max(40).optional() });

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
  'events:dashboard': ch<EventDashboard>()(byId, 'admin', 'booth.view'),
  'events:defaults': ch<BoothEvent>()(none, 'admin', 'events.manage'),
  'events:create': ch<BoothEvent>()(eventInputSchema, 'admin', 'events.manage'),
  // The event body is validated by EventService so field errors keep their plain names (e.g. 'name').
  'events:update': ch<BoothEvent>()(z.object({ id: idSchema, input: eventInputSchema.or(z.record(z.string(), z.unknown())) }), 'admin', 'events.manage'),
  'events:duplicate': ch<BoothEvent>()(byId, 'admin', 'events.manage'),
  'events:setStatus': ch<BoothEvent>()(z.object({ id: idSchema, status: z.enum(EVENT_STATUSES) }), 'admin', 'events.manage'),

  // Event categories and themes (booth only). Bodies are validated in EventThemeService.
  'eventCategories:list': ch<EventCategory[]>()(none, 'admin', 'booth.view'),
  'eventCategories:save': ch<EventCategory[]>()(z.object({ id: categoryIdSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'events.manage'),
  'eventCategories:delete': ch<EventCategory[]>()(z.object({ id: categoryIdSchema }), 'admin', 'events.manage'),
  'eventThemes:list': ch<EventTheme[]>()(none, 'admin', 'booth.view'),
  'eventThemes:get': ch<EventTheme>()(byId, 'admin', 'booth.view'),
  'eventThemes:save': ch<EventTheme>()(z.object({ id: idSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'templates.manage'),
  'eventThemes:delete': ch<{ ok: true }>()(byId, 'admin', 'templates.manage'),
  // Opens the file dialog; null when cancelled. The theme itself changes only when it is saved.
  'eventThemes:importArt': ch<{ asset: StoredAsset; warning: string | null } | null>()(importThemeArtSchema, 'admin', 'templates.manage'),

  // Print designs of one event (layout + theme + details). Bodies are validated in EventDesignService.
  'eventDesigns:list': ch<EventDesign[]>()(z.object({ eventId: idSchema }), 'admin', 'booth.view'),
  'eventDesigns:get': ch<EventDesign>()(byId, 'admin', 'booth.view'),
  'eventDesigns:save': ch<EventDesign>()(z.object({ eventId: idSchema, id: idSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'events.manage'),
  'eventDesigns:delete': ch<EventDesign[]>()(byId, 'admin', 'events.manage'),

  // Print sizes, collections and templates. Bodies are validated in TemplateService (field errors keep plain names).
  'formats:list': ch<PrintFormat[]>()(none, 'admin', 'booth.view'),
  'formats:save': ch<PrintFormat>()(z.object({ id: idSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'settings.manage'),
  'formats:setEnabled': ch<PrintFormat>()(z.object({ id: idSchema, enabled: z.boolean() }), 'admin', 'settings.manage'),
  'collections:list': ch<TemplateCollection[]>()(z.object({ includeArchived: z.boolean() }), 'admin', 'booth.view'),
  'collections:save': ch<TemplateCollection>()(z.object({ id: idSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'templates.manage'),
  'collections:delete': ch<{ id: string; movedTemplates: number }>()(byId, 'admin', 'templates.manage'),
  'collections:setStatus': ch<TemplateCollection>()(z.object({ id: idSchema, status: z.enum(['active', 'archived']) }), 'admin', 'templates.manage'),
  'templates:list': ch<TemplateSummary[]>()(templateListFilterSchema, 'admin', 'booth.view'),
  'templates:get': ch<TemplateDetail>()(z.object({ id: idSchema, versionId: idSchema.optional() }), 'admin', 'booth.view'),
  'templates:save': ch<TemplateDetail>()(z.object({ id: idSchema.nullable(), input: z.record(z.string(), z.unknown()) }), 'admin', 'templates.manage'),
  'templates:duplicate': ch<TemplateDetail>()(byId, 'admin', 'templates.manage'),
  'templates:restoreVersion': ch<TemplateDetail>()(z.object({ id: idSchema, versionId: idSchema }), 'admin', 'templates.manage'),
  'templates:rename': ch<TemplateSummary>()(z.object({ id: idSchema, name: z.string().max(200) }), 'admin', 'templates.manage'),
  'templates:setParties': ch<TemplateSummary>()(z.object({ id: idSchema, parties: z.array(z.enum(PARTIES)) }), 'admin', 'templates.manage'),
  'templates:delete': ch<{ id: string }>()(byId, 'admin', 'templates.manage'),
  'templates:setStatus': ch<TemplateSummary>()(z.object({ id: idSchema, status: z.enum(TEMPLATE_STATUSES) }), 'admin', 'templates.manage'),
  'templates:available': ch<TemplateSummary[]>()(none, 'admin', 'booth.view'),
  'templates:exportFile': ch<{ saved: boolean }>()(byId, 'admin', 'templates.manage'),
  'templates:importFile': ch<{ template: TemplateDetail; createdFormat: boolean } | null>()(none, 'admin', 'templates.manage'),
  'templates:exportPng': ch<{ saved: boolean }>()(z.object({ name: z.string().max(80), dataUrl: z.string().max(60_000_000) }), 'admin', 'templates.manage'),
  'events:getTemplates': ch<string[]>()(byId, 'admin', 'booth.view'),
  'events:setTemplates': ch<string[]>()(z.object({ id: idSchema, templateIds: z.array(idSchema).max(100) }), 'admin', 'events.manage'),

  // Settings
  'settings:getAll': ch<SettingsMap>()(none, 'admin', 'booth.view'),
  'settings:update': ch<SettingsMap>()(settingsUpdateSchema, 'admin', 'settings.manage'),

  // Assets: import goes through a native file dialog in main; the renderer never sends file paths.
  'assets:importImage': ch<StoredAsset | null>()(z.object({ kind: z.enum(ASSET_KINDS) }), 'admin', 'templates.manage'),
  'assets:get': ch<StoredAsset>()(byId, 'admin', 'booth.view'),

  // Booth window and system
  'booth:launch': ch<{ kioskOpen: boolean }>()(none, 'admin', 'booth.launch'),
  'system:info': ch<{ appVersion: string; build: string; installed: boolean; dataDirectory: string; platform: string; electron: string; schemaVersion: number; boothId: string }>()(
    none,
    'admin',
    'booth.view'
  ),
  'ready:check': ch<ReadyCheck>()(none, 'admin', 'booth.view'),
  'ready:setPaper': ch<PaperCount[]>()(setPaperSchema, 'admin', 'booth.launch'),
  // Backup: folders are picked in a native dialog in main; the renderer never sends a path.
  'backup:status': ch<BackupStatus>()(none, 'admin', 'booth.view'),
  'backup:chooseFolder': ch<BackupStatus | null>()(none, 'admin', 'settings.manage'),
  'backup:setOptions': ch<BackupStatus>()(backupOptionsSchema, 'admin', 'settings.manage'),
  'backup:run': ch<BackupStatus>()(none, 'admin', 'booth.launch'),
  'backup:inspect': ch<BackupPreview | null>()(none, 'admin', 'settings.manage'),
  'backup:restore': ch<{ ok: true }>()(z.object({ token: idSchema }), 'admin', 'settings.manage'),
  'system:openDataFolder': ch<{ ok: true }>()(none, 'admin', 'settings.manage'),

  // Devices: webcam and booth screen (Phase 3). Printers arrive in Phase 4.
  'devices:info': ch<DevicesInfo>()(none, 'admin', 'booth.view'),
  'devices:requestCameraAccess': ch<DevicesInfo>()(none, 'admin', 'devices.manage'),
  'devices:openTouchPermission': ch<{ ok: true }>()(none, 'admin', 'devices.manage'),
  'devices:save': ch<SettingsMap['hardware']>()(hardwareSettingsSchema, 'admin', 'devices.manage'),
  'devices:reportCamera': ch<{ ok: true }>()(reportCameraSchema, 'admin', 'booth.view'),

  // Sessions and photos (admin). Photos are private; only signed-in staff can list or save them.
  'sessions:list': ch<{ items: SessionSummary[]; total: number }>()(sessionListSchema, 'admin', 'booth.view'),
  'sessions:get': ch<SessionDetail>()(byId, 'admin', 'booth.view'),
  'sessions:saveFinal': ch<{ saved: boolean }>()(byId, 'admin', 'booth.view'),
  'sessions:deletePhotos': ch<SessionDetail>()(byId, 'admin', 'sessions.delete'),
  /** Staff mark a finished session paid (cash, GCash, other) or not paid; sent to SiquiCrafts Studio as a booth sale. */
  'sessions:markPaid': ch<SessionDetail>()(markPaidSchema, 'admin', 'booth.launch'),
  /** payCode: the guest's personal pay QR from the app (else the session's Session Pass is used). */
  'sessions:creditBalance': ch<CreditInfo>()(creditPayInput, 'admin', 'booth.launch'),
  'sessions:payWithCredits': ch<SessionDetail>()(creditPayInput, 'admin', 'booth.launch'),

  // Products and prices (entered by SiquiCrafts).
  // Uploaded sticker packs (SiquiCrafts' own or licensed artwork).
  'stickers:list': ch<StickerPack[]>()(none, 'admin', 'booth.view'),
  'stickers:savePack': ch<StickerPack>()(z.object({ id: idSchema.nullable(), input: stickerPackInputSchema }), 'admin', 'templates.manage'),
  'stickers:setPackEnabled': ch<StickerPack>()(z.object({ id: idSchema, enabled: z.boolean() }), 'admin', 'templates.manage'),
  'stickers:deletePack': ch<{ ok: true }>()(byId, 'admin', 'templates.manage'),
  'stickers:importFiles': ch<{ pack: StickerPack; added: number; skipped: { file: string; reason: string }[] } | null>()(byId, 'admin', 'templates.manage'),
  'stickers:remove': ch<StickerPack>()(byId, 'admin', 'templates.manage'),
  // Customer app (Phase 5): what is published to the app, and Session Passes at the booth.
  'customerApp:status': ch<CustomerAppStatus>()(none, 'admin', 'booth.view'),
  'customerApp:setInApp': ch<CustomerAppStatus>()(setInAppSchema, 'admin', 'templates.manage'),
  'customerApp:publish': ch<CustomerAppStatus>()(none, 'admin', 'templates.manage'),
  'customerApp:setOwnDesigns': ch<CustomerAppStatus>()(setOwnDesignsSchema, 'admin', 'templates.manage'),
  'kiosk:claimPass': ch<KioskPass>()(claimPassSchema, 'kiosk'),
  'products:list': ch<Product[]>()(z.object({ includeArchived: z.boolean().default(false) }), 'admin', 'booth.view'),
  'products:save': ch<Product>()(z.object({ id: idSchema.nullable(), input: productInputSchema }), 'admin', 'products.manage'),
  'products:setStatus': ch<Product>()(z.object({ id: idSchema, status: z.enum(PRODUCT_STATUSES) }), 'admin', 'products.manage'),
  'events:getProducts': ch<string[]>()(byId, 'admin', 'booth.view'),
  'events:setProducts': ch<string[]>()(z.object({ id: idSchema, productIds: z.array(idSchema).max(50) }), 'admin', 'events.manage'),

  // Printers and the print queue.
  'printers:system': ch<SystemPrinter[]>()(none, 'admin', 'booth.view'),
  'printers:list': ch<Printer[]>()(none, 'admin', 'booth.view'),
  'printers:add': ch<Printer[]>()(z.object({ systemName: z.string().min(1).max(300) }), 'admin', 'devices.manage'),
  'printers:update': ch<Printer[]>()(
    z.object({ id: idSchema, displayName: z.string().trim().min(1).max(80), model: z.enum(PRINTER_MODELS), enabled: z.boolean() }),
    'admin',
    'devices.manage'
  ),
  'printers:remove': ch<Printer[]>()(byId, 'admin', 'devices.manage'),
  'printers:saveProfile': ch<Printer[]>()(profileInputSchema, 'admin', 'devices.manage'),
  'printers:deleteProfile': ch<Printer[]>()(byId, 'admin', 'devices.manage'),
  'printers:confirmProfile': ch<Printer[]>()(z.object({ id: idSchema, confirmed: z.boolean() }), 'admin', 'devices.manage'),
  'printers:testPrint': ch<PrintJob>()(byId, 'admin', 'devices.manage'),
  'printers:routes': ch<PrintRoute[]>()(z.object({ scope: routesInputSchema.shape.scope }), 'admin', 'booth.view'),
  'printers:setRoutes': ch<PrintRoute[]>()(routesInputSchema, 'admin', 'events.manage'),
  'print:jobs': ch<PrintJob[]>()(none, 'admin', 'booth.view'),
  'print:eventJobs': ch<{ items: PrintJob[]; total: number }>()(eventJobsSchema, 'admin', 'booth.view'),
  // `png`: the design drawn with sample photos, base64. The preview is a smaller copy; the test print is full size.
  'print:designPreview': ch<SheetPreview>()(z.object({ designId: idSchema, png: pngData }), 'admin', 'booth.view'),
  'print:designTest': ch<PrintJob>()(z.object({ designId: idSchema, png: pngData }), 'admin', 'booth.launch'),
  'print:session': ch<PrintJob>()(z.object({ sessionId: idSchema, reprint: z.boolean(), copies: z.number().int().min(1).max(10).optional() }), 'admin', 'booth.launch'),
  'print:retry': ch<PrintJob>()(byId, 'admin', 'booth.launch'),
  'print:cancel': ch<PrintJob>()(byId, 'admin', 'booth.launch'),
  'print:sessionJobs': ch<PrintJob[]>()(byId, 'admin', 'booth.view'),

  // Cloud connection and QR photo delivery.
  'cloud:status': ch<CloudStatus>()(none, 'admin', 'booth.view'),
  'cloud:connect': ch<CloudStatus>()(cloudConnectSchema, 'admin', 'settings.manage'),
  'cloud:disconnect': ch<CloudStatus>()(none, 'admin', 'settings.manage'),
  'cloud:refresh': ch<CloudStatus>()(none, 'admin', 'booth.view'),
  'delivery:list': ch<DeliveryInfo[]>()(none, 'admin', 'booth.view'),
  'delivery:session': ch<DeliveryInfo | null>()(byId, 'admin', 'booth.view'),
  'delivery:retry': ch<DeliveryInfo>()(byId, 'admin', 'booth.launch'),
  // Own-photo print orders from the customer app, printed on the booth's strip printer.
  'printOrders:list': ch<PrintOrdersInfo>()(none, 'admin', 'booth.view'),
  'printOrders:print': ch<PrintJob>()(printOrderIdSchema, 'admin', 'booth.launch'),
  'printOrders:setStatus': ch<PrintOrdersInfo>()(printOrderStatusSchema, 'admin', 'booth.launch'),

  // Kiosk (customer-facing window): display config, the photo session, and the PIN-protected exit.
  'kiosk:products': ch<KioskProduct[]>()(none, 'kiosk'),
  'kiosk:config': ch<KioskConfig>()(none, 'kiosk'),
  'kiosk:templates': ch<KioskTemplate[]>()(kioskTemplatesSchema.default({ productId: null }), 'kiosk'),
  'kiosk:startSession': ch<StartedSession>()(startSessionSchema, 'kiosk'),
  'kiosk:savePhoto': ch<{ retakesUsed: number }>()(savePhotoSchema, 'kiosk'),
  'kiosk:saveProgress': ch<{ ok: true }>()(saveProgressSchema, 'kiosk'),
  'kiosk:interrupted': ch<InterruptedSession | null>()(none, 'kiosk'),
  /** `pin`: needed for a session that was already paid, so only staff can hand it back to its guest. */
  'kiosk:resumeSession': ch<ResumedSession>()(z.object({ sessionId: idSchema, pin: z.string().max(8).optional() }), 'kiosk'),
  'kiosk:payCredits': ch<{ ok: true }>()(kioskPayCreditsSchema, 'kiosk'),
  /** `ok` is false when the PIN is wrong. */
  'kiosk:payStaff': ch<{ ok: boolean }>()(kioskPayStaffSchema, 'kiosk'),
  /** Moves the photos already taken to another design of the same print size. */
  'kiosk:changeDesign': ch<StartedSession>()(changeDesignSchema, 'kiosk'),
  'kiosk:printPlan': ch<PrintPlan>()(z.object({ sessionId: idSchema }), 'kiosk'),
  'kiosk:printState': ch<{ state: GuestPrintState }>()(z.object({ sessionId: idSchema }), 'kiosk'),
  'kiosk:completeSession': ch<{ shortCode: string; printing: boolean; delivery: KioskDelivery | null }>()(completeSessionSchema, 'kiosk'),
  'kiosk:abandonSession': ch<{ ok: true }>()(z.object({ sessionId: idSchema }), 'kiosk'),
  'kiosk:reportCamera': ch<{ ok: true }>()(reportCameraSchema, 'kiosk'),
  'kiosk:exit': ch<{ ok: boolean }>()(kioskExitInputSchema, 'kiosk'),
  // Checked against an admin account with settings.manage (owners) in the main process.
  'kiosk:exitWithAccount': ch<{ ok: true }>()(kioskExitAccountInputSchema, 'kiosk')
} as const;

export type IpcChannel = keyof typeof IPC;
export type IpcInput<C extends IpcChannel> = z.input<(typeof IPC)[C]['input']>;
export type IpcOutput<C extends IpcChannel> = (typeof IPC)[C]['output'];
export type SettingsUpdate = { [K in SettingsSection]: { section: K; value: SettingsMap[K] } }[SettingsSection];

/** Notifications pushed from main to renderer windows. */
export type PushEvent = 'state:changed';
