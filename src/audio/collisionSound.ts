/**
 * Synthesized collision sounds — no audio assets.
 *
 * Each surface material has its own timbre, and impact speed drives gain,
 * brightness (filter cutoff), and pitch, so a gentle tap and a full-speed
 * slam sound like the same material at different energies:
 *
 *  - panel:  metallic thunk — short noise burst + resonant partials
 *  - bouncy: rubber spring — pitch-bending sine "boing" + soft thump
 *  - padded: muffled foam thud — lowpassed noise + low sine, very short
 *  - boost:  launch whoosh — rising sweep + filtered noise swell
 *
 * The AudioContext is created/resumed on a user gesture (pointer lock) to
 * satisfy browser autoplay policies. A short cooldown prevents machine-gun
 * retriggering while scraping along a surface.
 */

import type { CollisionEvent, SurfaceType } from '../physics/colliders';

/** Impact speed (m/s) mapped to full intensity. */
const FULL_IMPACT_SPEED = 12;
const COOLDOWN_MS = 70;

/** 0..1 intensity from impact speed (exported for tests). */
export const impactIntensity = (impactSpeed: number): number =>
  Math.max(0, Math.min(1, impactSpeed / FULL_IMPACT_SPEED));

/** Gain from intensity: quiet taps stay audible, slams don't clip. */
export const impactGain = (intensity: number): number =>
  0.04 + 0.5 * Math.pow(intensity, 1.4);

export class CollisionSound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastPlayedAt = 0;
  private volume = 0.8;
  private muted = false;

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.master && this.context) {
      this.master.gain.setValueAtTime(this.muted ? 0 : this.volume, this.context.currentTime);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.setVolume(this.volume);
  }

  /** Call from a user gesture (e.g. pointer lock) to unlock audio. */
  ensureStarted(): void {
    if (!this.context) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return;
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      // Gentle limiter so overlapping slams don't clip harshly.
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 8;
      this.master.connect(limiter);
      limiter.connect(this.context.destination);

      const length = this.context.sampleRate; // 1 s of white noise, reused
      this.noiseBuffer = this.context.createBuffer(1, length, this.context.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') {
      void this.context.resume();
    }
  }

  play(event: CollisionEvent): void {
    if (!this.context || !this.master || this.muted || this.volume <= 0) return;
    const now = performance.now();
    if (now - this.lastPlayedAt < COOLDOWN_MS) return;
    this.lastPlayedAt = now;

    const intensity = impactIntensity(event.impactSpeed);
    const gain = impactGain(intensity);
    switch (event.surface) {
      case 'bouncy':
        this.playBouncy(intensity, gain);
        break;
      case 'padded':
        this.playPadded(intensity, gain);
        break;
      case 'boost':
        this.playBoost(intensity, gain);
        break;
      case 'panel':
      default:
        this.playPanel(intensity, gain);
        break;
    }
  }

  // -- synth helpers -------------------------------------------------------

  private noiseBurst(
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    frequency: number,
    q = 0.8,
  ): void {
    if (!this.context || !this.master || !this.noiseBuffer) return;
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = 0.7 + Math.random() * 0.6;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const envelope = ctx.createGain();
    const t = ctx.currentTime;
    envelope.gain.setValueAtTime(gain, t);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.master);
    source.start(t, Math.random() * 0.5);
    source.stop(t + duration + 0.02);
  }

  private tone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    gain: number,
  ): void {
    if (!this.context || !this.master) return;
    const ctx = this.context;
    const osc = ctx.createOscillator();
    osc.type = type;
    const t = ctx.currentTime;
    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(gain, t);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(envelope);
    envelope.connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  // -- per-material voices ---------------------------------------------------

  private playPanel(intensity: number, gain: number): void {
    // Metallic thunk: bright noise click + two resonant partials whose
    // pitch rises slightly with impact energy.
    const pitch = 0.85 + intensity * 0.5;
    this.noiseBurst(0.07 + intensity * 0.05, gain * 0.9, 'bandpass', 900 + intensity * 2600, 1.1);
    this.tone('triangle', 196 * pitch, 150 * pitch, 0.16 + intensity * 0.12, gain * 0.8);
    this.tone('sine', 587 * pitch, 520 * pitch, 0.1 + intensity * 0.1, gain * 0.35);
    if (intensity > 0.45) {
      this.tone('sine', 1244 * pitch, 1100 * pitch, 0.07, gain * 0.18);
    }
  }

  private playBouncy(intensity: number, gain: number): void {
    // Rubber spring: pitch bends up then settles; harder hit = deeper bend.
    const base = 160 + intensity * 120;
    this.tone('sine', base * 0.6, base * 1.9, 0.16 + intensity * 0.1, gain * 0.9);
    this.tone('triangle', base * 1.9, base * 1.2, 0.12, gain * 0.3);
    this.noiseBurst(0.05, gain * 0.35, 'lowpass', 700 + intensity * 900);
  }

  private playPadded(intensity: number, gain: number): void {
    // Foam: everything lowpassed and short; barely any pitch.
    this.noiseBurst(0.09 + intensity * 0.06, gain * 0.8, 'lowpass', 320 + intensity * 500);
    this.tone('sine', 82, 55, 0.12 + intensity * 0.06, gain * 0.7);
  }

  private playBoost(intensity: number, gain: number): void {
    // Launch: rising sweep + noise swell, longer than an impact.
    const top = 520 + intensity * 500;
    this.tone('sawtooth', 140, top, 0.32, gain * 0.22);
    this.tone('sine', 280, top * 2, 0.32, gain * 0.4);
    this.noiseBurst(0.3, gain * 0.4, 'bandpass', 600 + intensity * 1400, 0.7);
  }
}

export type { SurfaceType };
