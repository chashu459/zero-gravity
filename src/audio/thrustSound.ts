/**
 * Synthesized thrust/brake feedback sounds — no audio assets.
 * Thrust: short filtered-noise whoosh + rising sine blip.
 * Brake: softer descending whoosh. Both scale with feedback intensity
 * and respect the collision-sound volume/mute settings via setVolume.
 */
export class ThrustSound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 0.8;
  private muted = false;
  private lastPlayedAt = 0;

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  ensureStarted(): void {
    if (!this.context) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') void this.context.resume();
  }

  /** prominence 1 = forward engine, ~0.3 = side adjustment thruster. */
  playThrust(intensity: number, prominence = 1): void {
    const p = Math.max(0.15, Math.min(1, prominence));
    this.play(intensity * (0.35 + 0.65 * p), 380 + 220 * p, 560 + 420 * p, 0.12 + 0.06 * p);
  }

  playBrake(intensity: number): void {
    this.play(intensity * 0.7, 420, 240, 0.22);
  }

  private play(intensity: number, fromHz: number, toHz: number, seconds: number): void {
    if (!this.context || !this.master || this.muted || this.volume <= 0 || intensity <= 0) return;
    const now = performance.now();
    if (now - this.lastPlayedAt < 90) return;
    this.lastPlayedAt = now;
    const t = this.context.currentTime;
    const gainValue = Math.min(0.22, 0.13 * intensity) * this.volume;

    // Noise whoosh through a sweeping bandpass.
    const noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * seconds, this.context.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.context.createBufferSource();
    noise.buffer = noiseBuffer;
    const band = this.context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.2;
    band.frequency.setValueAtTime(fromHz, t);
    band.frequency.exponentialRampToValueAtTime(toHz, t + seconds);
    const noiseGain = this.context.createGain();
    noiseGain.gain.setValueAtTime(0, t);
    noiseGain.gain.linearRampToValueAtTime(gainValue, t + 0.03);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(this.master);
    noise.start(t);

    // Soft tonal blip underneath.
    const osc = this.context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fromHz / 3, t);
    osc.frequency.exponentialRampToValueAtTime(toHz / 3, t + seconds);
    const oscGain = this.context.createGain();
    oscGain.gain.setValueAtTime(0, t);
    oscGain.gain.linearRampToValueAtTime(gainValue * 0.5, t + 0.03);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(oscGain);
    oscGain.connect(this.master);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
  }
}
