/**
 * Sound in and out: the microphone (and the pitch heard on it), the metronome click and the
 * guide tone. Everything shares one AudioContext, which phones insist is started by a tap.
 */
import { detectPitch, freqToMidi, midiToFreq } from '../engine/pitch';

export interface Heard {
  /** Fractional MIDI note, or null when there is sound but no clear pitch. */
  midi: number | null;
  /** 0–1 loudness. */
  level: number;
}

type Ctor = typeof AudioContext;

export class FiddleAudio {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buffer: Float32Array<ArrayBuffer> | null = null;
  /** Guide tones still sounding, so they can be cut off on pause. */
  private voices = new Set<{ osc: OscillatorNode[]; gain: GainNode }>();

  get listening(): boolean {
    return !!this.analyser;
  }

  /** The audio context, created on first use. Call from a click or tap. */
  private context(): AudioContext | null {
    if (!this.ctx) {
      const AC: Ctor | undefined =
        typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext);
      if (!AC) return null;
      try {
        this.ctx = new AC();
      } catch {
        return null;
      }
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.9;
      this.out.connect(this.ctx.destination);
    }
    // iOS parks the context as 'interrupted' after a call or a screen lock, not only 'suspended'.
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Wake the audio system; safe to call on any tap. */
  wake(): void {
    this.context();
  }

  /**
   * Ask for the microphone and start listening. Rejects with a message fit to show the player.
   * Echo cancelling, noise suppression and automatic gain are all switched off: they are built
   * for speech and bend the pitch of a held note.
   */
  async startMic(): Promise<void> {
    if (this.analyser) return;
    const ctx = this.context();
    if (!ctx) throw new Error('This browser cannot play or record sound.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use a microphone. (On a phone, the page must be opened over https.)');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
        video: false,
      });
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('The microphone is blocked. Allow it for this site in the browser, then try again.');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new Error('No microphone was found.');
      throw new Error('The microphone could not be started.');
    }
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.source.connect(this.analyser);
    this.buffer = new Float32Array(this.analyser.fftSize);
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  }

  stopMic(): void {
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.stream = null;
    this.analyser = null;
    this.buffer = null;
  }

  /** What the microphone hears right now, or null in silence or when it is off. */
  hear(a4 = 440): Heard | null {
    if (!this.analyser || !this.buffer || !this.ctx) return null;
    this.analyser.getFloatTimeDomainData(this.buffer);
    const reading = detectPitch(this.buffer, this.ctx.sampleRate);
    if (!reading) return null;
    // A breathy or scratchy sound has a "pitch" too, but not one worth judging.
    return { midi: reading.clarity >= 0.8 ? freqToMidi(reading.freq, a4) : null, level: reading.level };
  }

  /** Metronome tick; the first beat of the bar is higher. */
  click(accent: boolean): void {
    const ctx = this.context();
    if (!ctx || !this.out) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1760 : 1320;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.16 : 0.1, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    osc.connect(gain).connect(this.out);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  /** A soft string-like tone at `midi` for `seconds`: the guide to play along with. */
  tone(midi: number, seconds: number, a4 = 440, volume = 0.16): void {
    const ctx = this.context();
    if (!ctx || !this.out) return;
    const t = ctx.currentTime;
    const freq = midiToFreq(midi, a4);
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(6000, freq * 5);
    const end = t + Math.max(0.12, seconds);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.04);
    gain.gain.setValueAtTime(volume, Math.max(t + 0.05, end - 0.08));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    const oscs: OscillatorNode[] = [];
    // Two slightly detuned saws: fuller than one, and it stops the tone sounding like a test signal.
    for (const cents of [-4, 4]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t);
      osc.stop(end + 0.02);
      oscs.push(osc);
    }
    filter.connect(gain).connect(this.out);
    const voice = { osc: oscs, gain };
    this.voices.add(voice);
    oscs[0].onended = () => this.voices.delete(voice);
  }

  private held: { osc: OscillatorNode[]; gain: GainNode } | null = null;

  /** Start (or re-pitch) a tone that sounds until `release`: a key held down on the keyboard. */
  hold(midi: number, a4 = 440): void {
    const ctx = this.context();
    if (!ctx || !this.out) return;
    const freq = midiToFreq(midi, a4);
    const t = ctx.currentTime;
    if (this.held) {
      this.held.osc.forEach((o) => o.frequency.setValueAtTime(freq, t));
      return;
    }
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 4200;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16, t + 0.03);
    const osc = [-4, 4].map((cents) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = cents;
      o.connect(filter);
      o.start(t);
      return o;
    });
    filter.connect(gain).connect(this.out);
    this.held = { osc, gain };
  }

  /** Stop the held tone. */
  release(): void {
    const held = this.held;
    this.held = null;
    if (!held || !this.ctx) return;
    const t = this.ctx.currentTime;
    try {
      held.gain.gain.cancelScheduledValues(t);
      held.gain.gain.setTargetAtTime(0.0001, t, 0.025);
      held.osc.forEach((o) => o.stop(t + 0.15));
    } catch {
      // already stopped
    }
  }

  /** Stop any guide tones still sounding. */
  hush(): void {
    this.release();
    const t = this.ctx?.currentTime ?? 0;
    for (const v of this.voices) {
      try {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setTargetAtTime(0.0001, t, 0.02);
        v.osc.forEach((o) => o.stop(t + 0.1));
      } catch {
        // already stopped
      }
    }
    this.voices.clear();
  }

  dispose(): void {
    this.hush();
    this.stopMic();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.out = null;
  }
}
