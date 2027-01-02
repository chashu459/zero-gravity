/** Synthesized checkpoint chimes for the time trial. */
export class CheckpointSound {
  private context: AudioContext | null = null;

  private ensure(): AudioContext | null {
    if (!this.context) {
      const Ctor = window.AudioContext;
      if (!Ctor) return null;
      this.context = new Ctor();
    }
    if (this.context.state === 'suspended') void this.context.resume();
    return this.context;
  }

  private note(freq: number, delay: number, gainValue: number, volume: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(gainValue * volume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.75);
    // Harmonic sparkle.
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2;
    gain2.gain.setValueAtTime(0, start);
    gain2.gain.linearRampToValueAtTime(gainValue * 0.35 * volume, start + 0.01);
    gain2.gain.exponentialRampToValueAtTime(0.0001, start + 0.4);
    osc2.connect(gain2).connect(ctx.destination);
    osc2.start(start);
    osc2.stop(start + 0.45);
  }

  start(volume: number): void {
    this.note(523.25, 0, 0.25, volume);
    this.note(783.99, 0.09, 0.25, volume);
  }

  checkpoint(index: number, volume: number): void {
    const scale = [659.25, 739.99, 830.61, 987.77, 1108.73, 1244.51, 1396.91, 1567.98];
    this.note(scale[Math.min(index, scale.length - 1)] ?? 880, 0, 0.3, volume);
  }

  finish(volume: number): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) =>
      this.note(freq, i * 0.11, 0.3, volume),
    );
  }
}
