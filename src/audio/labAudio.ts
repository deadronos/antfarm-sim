import type { FoodKind } from '../sim/types';

/**
 * Optional, muted-by-default procedural Web Audio API foley synthesizer for Formicarium Lab.
 * Lazily initializes AudioContext only after explicit user unmute + interaction.
 */
class LabAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private enabled = false;
  private lastSoilMs = 0;
  private unloadBound = false;

  private readonly handlePageHide = (e: PageTransitionEvent): void => {
    if (!this.ctx) return;
    if (e.persisted) {
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
      return;
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.noiseBuf = null;
    if (ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  };

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (next) {
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume();
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.unloadBound) {
      window.addEventListener('pagehide', this.handlePageHide);
      this.unloadBound = true;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (!this.noiseBuf && this.ctx) {
      const len = Math.floor(this.ctx.sampleRate * 0.45);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Soft pink/brownish earth-grain noise
        last = (last + 0.08 * white) / 1.08;
        data[i] = Math.max(-1, Math.min(1, last * 3.2 + white * 0.25));
      }
      this.noiseBuf = buf;
    }
    return this.ctx;
  }

  /** Granular soil sculpting / packing foley (rate-limited for smooth drag sculpting) */
  public playSoilSculpt(isPack = false): void {
    if (!this.enabled) return;
    const nowMs = performance.now();
    if (nowMs - this.lastSoilMs < 85) return;
    this.lastSoilMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = (isPack ? 0.68 : 1.05) + Math.random() * 0.22;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isPack ? 420 : 980, t);
    filter.Q.value = isPack ? 1.8 : 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(isPack ? 0.11 : 0.085, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + (isPack ? 0.12 : 0.095));

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.14);
  }

  /** Airy atomizer mist spritz foley */
  public playMistSpray(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 1.65;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.09, t + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

    src.connect(hp).connect(gain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.3);
  }

  /** Subtle crisp glass tap resonance foley */
  public playGlassTap(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const t = ctx.currentTime;
    const freqs = [1480, 2390];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t);

      const gain = ctx.createGain();
      const peak = i === 0 ? 0.09 : 0.045;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + (i === 0 ? 0.14 : 0.09));

      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  /** Food placement foley tuned per food kind (honeydew plop, seed scatter, protein/leaf tap) */
  public playFoodDrop(kind: FoodKind): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const t = ctx.currentTime;
    if (kind === 'honeydew') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(260, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.045);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.11);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.085, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.13);
      return;
    }

    if (kind === 'seed') {
      if (!this.noiseBuf) return;
      const offsets = [0, 0.032, 0.068];
      for (let i = 0; i < offsets.length; i++) {
        const start = t + offsets[i];
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.playbackRate.value = 1.45 + Math.random() * 0.45;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1950 + i * 320, start);
        bp.Q.value = 3.2;

        const gain = ctx.createGain();
        const peak = 0.065 - i * 0.014;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.024);

        src.connect(bp).connect(gain).connect(ctx.destination);
        src.start(start);
        src.stop(start + 0.03);
      }
      return;
    }

    if (kind === 'leaf') {
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.playbackRate.value = 1.25;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1550, t);
        bp.Q.value = 1.6;

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, t);
        nGain.gain.exponentialRampToValueAtTime(0.055, t + 0.008);
        nGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.075);

        src.connect(bp).connect(nGain).connect(ctx.destination);
        src.start(t);
        src.stop(t + 0.085);
      }
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(320, t + 0.045);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.03, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.05);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.055);
      return;
    }

    // protein: subtle soft organic tap
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(135, t + 0.06);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.075, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.07);

    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  }
}

export const labAudio = new LabAudioEngine();
