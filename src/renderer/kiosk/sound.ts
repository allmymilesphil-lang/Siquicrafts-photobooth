let audio: AudioContext | null = null;

/** A short, soft beep for the countdown and the shutter. Sound is a bonus: it never stops a session. */
export function beep(frequency: number) {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime;
    o.frequency.value = frequency;
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(t + 0.2);
  } catch {
    // no sound output on this computer
  }
}
