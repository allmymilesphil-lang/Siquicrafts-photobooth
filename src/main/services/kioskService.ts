import type { KioskConfig } from '@shared/schemas/booth';
import type { Repos } from './context';
import type { SettingsService } from './settingsService';
import { assetUrl } from './assetService';
import type { KioskStickerPack } from '@shared/schemas/stickerPacks';

/** Display configuration for the customer kiosk. Deliberately excludes any admin or customer data. */
export class KioskService {
  constructor(private repos: Repos, private settings: SettingsService, private stickerPacks: () => KioskStickerPack[] = () => []) {}

  config(): KioskConfig {
    const op = this.repos.operating.get();
    const booth = this.settings.get('booth');
    const business = this.settings.get('business');
    const kiosk = this.settings.get('kiosk');
    const ev = op.mode === 'event' && op.activeEventId ? this.repos.events.get(op.activeEventId) : undefined;
    const hw = this.settings.get('hardware');
    const [cw, chh] = hw.captureResolution.split('x').map(Number) as [number, number];
    const base = {
      thankYouSeconds: kiosk.thankYouSeconds,
      camera: { deviceId: hw.cameraDeviceId, width: cw, height: chh },
      hideCursor: hw.hideCursor,
      boothName: booth.boothName,
      businessName: business.businessName,
      inactivityTimeoutSeconds: kiosk.inactivityTimeoutSeconds,
      showConsentNotice: kiosk.showConsentNotice,
      consentNotice: kiosk.consentNotice,
      stickersEnabled: kiosk.stickersEnabled,
      stickerPacks: kiosk.stickersEnabled ? this.stickerPacks() : [],
      customerAppEnabled: !!this.settings.get('cloud').appPageUrl && !!this.repos.delivery.link(),
      creditsEnabled: !!this.repos.delivery.link(),
      passportStamp: kiosk.passportStamp && (!ev || ev.status !== 'active' || ev.booth.passportStamp),
      voice: kiosk.voice,
      voiceName: kiosk.voiceName,
      movingClip: kiosk.movingClip && !!this.repos.delivery.link(),
      stampPlace: ev && ev.status === 'active' ? ev.name.slice(0, 40) : kiosk.stampPlace
    };
    if (ev && ev.status === 'active') {
      return {
        ...base,
        mode: 'event',
        eventId: ev.id,
        eventName: ev.name,
        welcomeTitle: ev.branding.welcomeTitle,
        welcomeMessage: ev.branding.welcomeMessage,
        primaryColor: ev.branding.primaryColor,
        accentColor: ev.branding.accentColor,
        welcomeArtworkUrl: ev.branding.welcomeArtworkAssetId ? assetUrl(ev.branding.welcomeArtworkAssetId) : null,
        logoUrl: ev.branding.logoAssetId ? assetUrl(ev.branding.logoAssetId) : null,
        sessionConfig: ev.sessionConfig
      };
    }
    const t = this.settings.get('touristMode');
    return {
      ...base,
      mode: 'tourist',
      eventId: null,
      eventName: null,
      welcomeTitle: t.welcomeTitle,
      welcomeMessage: t.welcomeMessage,
      primaryColor: t.primaryColor,
      accentColor: t.accentColor,
      welcomeArtworkUrl: null,
      logoUrl: null,
      sessionConfig: t.sessionConfig
    };
  }
}
