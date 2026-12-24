/**
 * The booth's voice: short lines spoken by the computer's own voices, on this computer and without internet.
 * Like the beeps it is a bonus: without a usable voice the booth stays with beeps, and it never stops a session.
 */
export type VoiceInfo = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService' | 'default'>;

/** macOS also lists joke and robot voices as English voices. */
const JOKES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
/** Clear, friendly voices that Macs come with, best first. */
const LIKED = ['Samantha', 'Karen', 'Moira', 'Tessa', 'Daniel'];

/** English voices that work without internet. */
export const usableVoices = <T extends VoiceInfo>(all: T[]) => all.filter((v) => v.localService && /^en\b/i.test(v.lang) && !JOKES.test(v.name));

/** The chosen voice, or a good one when none is chosen or it is no longer on this computer. */
export function pickVoice<T extends VoiceInfo>(all: T[], chosen: string): T | null {
  const list = usableVoices(all);
  const liked = LIKED.map((name) => list.find((v) => v.name.startsWith(name))).find((v) => v);
  return list.find((v) => v.name === chosen) ?? liked ?? list.find((v) => v.default) ?? list[0] ?? null;
}

/** What to say when the countdown shows `n`; null = nothing (a beep instead). */
export function countdownLine(n: number, seconds: number): string | null {
  if (n <= 3) return String(n);
  return n === seconds ? 'Ready?' : null;
}

/** Said right before the photo is taken; the photo waits this long so that guests can react. */
export const SMILE = 'Smile!';
export const SMILE_MS = 700;

/** After a photo, with how many are still to come. */
export const afterPhotoLine = (left: number) => (left === 0 ? 'All done! Beautiful!' : left === 1 ? 'Lovely! Last one.' : 'Nice! Next pose.');

const synth = () => (typeof window === 'undefined' ? undefined : window.speechSynthesis);

export function allVoices(): SpeechSynthesisVoice[] {
  try {
    return synth()?.getVoices() ?? [];
  } catch {
    return [];
  }
}

/** Speaks right away, in place of anything still being said. False when this computer has no usable voice. */
export function say(text: string, chosen: string): boolean {
  try {
    const voice = pickVoice(allVoices(), chosen);
    const s = synth();
    if (!voice || !s) return false;
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.1;
    s.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopTalking() {
  try {
    synth()?.cancel();
  } catch {
    // nothing was being said
  }
}

/** Waits until the current line is finished, but never longer than `maxMs`. */
export async function untilQuiet(maxMs: number) {
  const end = Date.now() + maxMs;
  while (Date.now() < end && (synth()?.speaking || synth()?.pending)) await new Promise((r) => setTimeout(r, 50));
}
