import { describe, expect, it } from 'vitest';
import { claimPassSchema, parsePassInput } from '@shared/schemas/customerApp';

describe('Session Pass input', () => {
  const token = 'AbCdEfGhIjKlMnOpQrStUv_-';
  it('reads the app link from the QR code', () => {
    expect(parsePassInput(`https://siquicraft.pages.dev/booth#p=${token}`)).toEqual({ token });
  });
  it('reads a typed code in any case, with spaces or a dash', () => {
    expect(parsePassInput('hyq-tma')).toEqual({ code: 'HYQTMA' });
    expect(parsePassInput(' HYQ TMA ')).toEqual({ code: 'HYQTMA' });
  });
  it('refuses other QR codes, including photo download links', () => {
    expect(parsePassInput(`https://siquicraft.pages.dev/photos#t=${token}`)).toBeNull();
    expect(parsePassInput('https://example.com')).toBeNull();
    expect(parsePassInput('HELLO0')).toBeNull(); // 0 and O are left out of codes so they cannot be mixed up
  });
  it('only sends a token or a code to the cloud', () => {
    expect(claimPassSchema.safeParse({ token }).success).toBe(true);
    expect(claimPassSchema.safeParse({ code: 'HYQTMA' }).success).toBe(true);
    expect(claimPassSchema.safeParse({ code: 'short' }).success).toBe(false);
  });
});
