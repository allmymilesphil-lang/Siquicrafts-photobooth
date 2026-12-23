import { describe, expect, it } from 'vitest';
import { afterPhotoLine, countdownLine, pickVoice, usableVoices, type VoiceInfo } from '../../src/renderer/lib/voice';

const v = (name: string, lang = 'en-US', localService = true, isDefault = false): VoiceInfo => ({ name, lang, localService, default: isDefault });
const mac = [v('Albert'), v('Bad News'), v('Daniel', 'en-GB'), v('Fred'), v('Samantha', 'en-US', true, true), v('Thomas', 'fr-FR'), v('Online', 'en-US', false), v('Zarvox')];

describe('booth voice', () => {
  it('offers English voices that work offline, without the joke voices', () => {
    expect(usableVoices(mac).map((x) => x.name)).toEqual(['Daniel', 'Samantha']);
  });

  it('uses the chosen voice, else a good one, else none', () => {
    expect(pickVoice(mac, 'Daniel')?.name).toBe('Daniel');
    expect(pickVoice(mac, 'No longer here')?.name).toBe('Samantha');
    expect(pickVoice([v('Someone')], '')?.name).toBe('Someone');
    expect(pickVoice([v('Thomas', 'fr-FR'), v('Online', 'en-US', false)], '')).toBeNull();
  });

  it('says Ready and the last three numbers; beeps fill the rest', () => {
    const said = (seconds: number) => Array.from({ length: seconds }, (_, i) => countdownLine(seconds - i, seconds));
    expect(said(6)).toEqual(['Ready?', null, null, '3', '2', '1']);
    expect(said(3)).toEqual(['3', '2', '1']);
    expect([2, 1, 0].map(afterPhotoLine)).toEqual(['Nice! Next pose.', 'Lovely! Last one.', 'All done! Beautiful!']);
  });
});
