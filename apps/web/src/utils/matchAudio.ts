import type { MatchEvent } from '@fm-web/engine';

type AudioContextCtor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Zero-asset Web Audio API stadium SFX synthesizer.
 * Generates referee whistles, ball kick thumps, woodwork clangs, and crowd swells
 * while degrading gracefully in headless or audio-restricted environments.
 */
export class MatchAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = true;
  private lastKickAtMs = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) {
      this.unlock();
    }
  }

  /** Must be called from a user gesture to resume browser AudioContext cleanly. */
  public unlock(): void {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return;
    try {
      if (!this.ctx) {
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      this.ctx = null;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private scheduleWhistleBlast(ctx: AudioContext, startOffset: number, duration: number): void {
    const t0 = ctx.currentTime + startOffset;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const gain = ctx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(2760, t0);
    osc2.frequency.setValueAtTime(2845, t0);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(40, t0);
    lfoGain.gain.setValueAtTime(55, t0);
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    lfoGain.connect(osc2.frequency);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.08, t0 + 0.02);
    gain.gain.setValueAtTime(0.075, t0 + Math.max(0.04, duration - 0.04));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(t0);
    osc2.start(t0);
    lfo.start(t0);

    const stopAt = t0 + duration + 0.02;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    lfo.stop(stopAt);
  }

  public playWhistle(kind: 'kickoff' | 'halftime' | 'fulltime' | 'foul'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      if (kind === 'kickoff') {
        this.scheduleWhistleBlast(ctx, 0, 0.34);
      } else if (kind === 'foul') {
        this.scheduleWhistleBlast(ctx, 0, 0.24);
      } else if (kind === 'halftime') {
        this.scheduleWhistleBlast(ctx, 0, 0.2);
        this.scheduleWhistleBlast(ctx, 0.28, 0.36);
      } else {
        this.scheduleWhistleBlast(ctx, 0, 0.16);
        this.scheduleWhistleBlast(ctx, 0.23, 0.16);
        this.scheduleWhistleBlast(ctx, 0.46, 0.48);
      }
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }

  public playKick(power: 'pass' | 'shot' = 'pass'): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastKickAtMs < 180) return;
    this.lastKickAtMs = now;

    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(power === 'shot' ? 165 : 130, t0);
      osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.09);

      gain.gain.setValueAtTime(power === 'shot' ? 0.16 : 0.09, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.1);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.11);
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }

  public playWoodwork(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(480, t0);
      osc2.frequency.setValueAtTime(742, t0);
      gain.gain.setValueAtTime(0.14, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc1.start(t0);
      osc2.start(t0);
      osc1.stop(t0 + 0.46);
      osc2.stop(t0 + 0.46);
    } catch {
      // Ignore
    }
  }

  public playCrowd(kind: 'goal' | 'chance'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(kind === 'goal' ? 920 : 720, t0);
      filter.Q.setValueAtTime(0.65, t0);

      const gain = ctx.createGain();
      const peak = kind === 'goal' ? 0.24 : 0.12;
      const hold = kind === 'goal' ? 1.35 : 0.55;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + hold);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      src.start(t0);
      src.stop(t0 + hold + 0.05);
    } catch {
      // Ignore
    }
  }

  public handleEvent(event: MatchEvent): void {
    if (this.muted) return;
    switch (event.type) {
      case 'KICKOFF':
        this.playWhistle('kickoff');
        break;
      case 'HALF_TIME':
        this.playWhistle('halftime');
        break;
      case 'FULL_TIME':
        this.playWhistle('fulltime');
        break;
      case 'GOAL':
      case 'OWN_GOAL':
        this.playCrowd('goal');
        break;
      case 'SAVE':
      case 'BIG_CHANCE':
        this.playCrowd('chance');
        break;
      case 'WOODWORK':
        this.playWoodwork();
        this.playCrowd('chance');
        break;
      case 'FOUL':
      case 'PENALTY_AWARDED':
      case 'YELLOW_CARD':
      case 'RED_CARD':
      case 'OFFSIDE':
        this.playWhistle('foul');
        break;
      default:
        break;
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.noiseBuffer = null;
    }
  }
}
