/**
 * Generative ambient background music — no audio assets.
 *
 * Slow detuned pad chords drifting through a minor-add9 progression,
 * a quiet sub drone underneath, and sparse pentatonic plucks through a
 * feedback delay for space. Everything is scheduled ahead on the Web
 * Audio clock; volume is deliberately low so collision sounds and chat
 * stay in front.
 */

const CHORDS: readonly (readonly number[])[] = [
  // A minor add9, F major 7, C major add9, G add9 (Hz, root position-ish)
  [110.0, 164.81, 246.94, 329.63],
  [87.31, 130.81, 220.0, 329.63],
  [130.81, 196.0, 246.94, 392.0],
  [98.0, 146.83, 220.0, 293.66],
];
const PLUCK_SCALE = [440.0, 523.25, 587.33, 659.25, 783.99, 880.0];
const CHORD_SECONDS = 9;

export class AmbientMusic {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private timer: number | null = null;
  private chordIndex = 0;
  private nextChordAt = 0;
  private volume = 0.35;

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.volume * 0.5, this.context.currentTime, 0.4);
    }
  }

  /** Must be called from a user gesture (pointer lock) at least once. */
  ensureStarted(): void {
    if (!this.context) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = this.volume * 0.5;
      const compressor = this.context.createDynamicsCompressor();
      this.master.connect(compressor);
      compressor.connect(this.context.destination);

      // Feedback delay as a cheap space/reverb send for plucks.
      const delay = this.context.createDelay(2);
      delay.delayTime.value = 0.42;
      const feedback = this.context.createGain();
      feedback.gain.value = 0.38;
      const delayFilter = this.context.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 1800;
      delay.connect(delayFilter);
      delayFilter.connect(feedback);
      feedback.connect(delay);
      const delayOut = this.context.createGain();
      delayOut.gain.value = 0.5;
      delay.connect(delayOut);
      delayOut.connect(this.master);
      this.delaySend = this.context.createGain();
      this.delaySend.gain.value = 0.7;
      this.delaySend.connect(delay);

      this.nextChordAt = this.context.currentTime + 0.1;
      this.timer = window.setInterval(() => this.schedule(), 500);
    }
    if (this.context.state === 'suspended') {
      void this.context.resume();
    }
  }

  private schedule(): void {
    if (!this.context || !this.master) return;
    const horizon = this.context.currentTime + 2;
    while (this.nextChordAt < horizon) {
      this.playChord(this.nextChordAt);
      this.nextChordAt += CHORD_SECONDS;
    }
    // Sparse plucks: ~one every few seconds, sometimes none.
    if (Math.random() < 0.45) {
      this.playPluck(this.context.currentTime + Math.random() * 1.5);
    }
  }

  private playChord(at: number): void {
    if (!this.context || !this.master) return;
    const chord = CHORDS[this.chordIndex % CHORDS.length] ?? CHORDS[0]!;
    this.chordIndex += 1;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(500, at);
    filter.frequency.linearRampToValueAtTime(900, at + CHORD_SECONDS * 0.6);
    filter.frequency.linearRampToValueAtTime(450, at + CHORD_SECONDS + 3);
    filter.connect(this.master);

    for (const freq of chord) {
      for (const detune of [-6, 5]) {
        const osc = this.context.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const gain = this.context.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.045, at + 3.5);
        gain.gain.setValueAtTime(0.045, at + CHORD_SECONDS - 1);
        gain.gain.linearRampToValueAtTime(0, at + CHORD_SECONDS + 3);
        osc.connect(gain);
        gain.connect(filter);
        osc.start(at);
        osc.stop(at + CHORD_SECONDS + 3.2);
      }
    }
    // Sub drone on the root, an octave down.
    const sub = this.context.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = (chord[0] ?? 110) / 2;
    const subGain = this.context.createGain();
    subGain.gain.setValueAtTime(0, at);
    subGain.gain.linearRampToValueAtTime(0.06, at + 4);
    subGain.gain.linearRampToValueAtTime(0, at + CHORD_SECONDS + 3);
    sub.connect(subGain);
    subGain.connect(this.master);
    sub.start(at);
    sub.stop(at + CHORD_SECONDS + 3.2);
  }

  private playPluck(at: number): void {
    if (!this.context || !this.master || !this.delaySend) return;
    const freq = PLUCK_SCALE[Math.floor(Math.random() * PLUCK_SCALE.length)] ?? 440;
    const osc = this.context.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.07, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 2.8);
    osc.connect(gain);
    gain.connect(this.master);
    gain.connect(this.delaySend);
    osc.start(at);
    osc.stop(at + 3);
  }
}
