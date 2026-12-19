import { ChessAudio, Sfx } from './audio';

const ALL: Sfx[] = [
  'select', 'move', 'hop', 'jab', 'stomp', 'bolt', 'fizz', 'ram', 'whoosh', 'shatter', 'smash',
  'wololo', 'fall', 'respawn', 'merge', 'promote', 'walls', 'warn', 'win', 'lose', 'draw',
];

/** Just enough of Web Audio to count what a sound asks for. */
function fakeAudio() {
  const started: string[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
    cancelScheduledValues() {},
  });
  const node = (kind: string) => ({
    type: '',
    buffer: null,
    frequency: param(),
    gain: param(),
    Q: param(),
    connect(next: unknown) {
      return next;
    },
    start() {
      started.push(kind);
    },
    stop() {},
  });
  class FakeContext {
    state = 'running';
    currentTime = 0;
    sampleRate = 8000;
    destination = {};
    createGain = () => node('gain');
    createOscillator = () => node('osc');
    createBufferSource = () => node('noise');
    createBiquadFilter = () => node('filter');
    createBuffer = (_c: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
    resume = () => Promise.resolve();
    close = () => Promise.resolve();
  }
  return { FakeContext, started };
}

describe('Crazy Chess sounds', () => {
  const original = (window as unknown as { AudioContext?: unknown }).AudioContext;
  afterEach(() => {
    (window as unknown as { AudioContext?: unknown }).AudioContext = original;
  });

  it('makes every sound out of at least one voice', () => {
    const { FakeContext, started } = fakeAudio();
    (window as unknown as { AudioContext?: unknown }).AudioContext = FakeContext;
    const audio = new ChessAudio();
    for (const name of ALL) {
      started.length = 0;
      audio.play(name);
      expect(started.length, name).toBeGreaterThan(0);
    }
  });

  it('is silent when muted', () => {
    const { FakeContext, started } = fakeAudio();
    (window as unknown as { AudioContext?: unknown }).AudioContext = FakeContext;
    const audio = new ChessAudio();
    audio.muted = true;
    for (const name of ALL) audio.play(name);
    expect(started.length).toBe(0);
  });

  it('plays the tune until it is stopped, whether or not sound effects are muted', () => {
    const { FakeContext, started } = fakeAudio();
    (window as unknown as { AudioContext?: unknown }).AudioContext = FakeContext;
    const audio = new ChessAudio();
    audio.muted = true;
    audio.startMusic();
    expect(audio.musicPlaying).toBe(true);
    expect(started.filter((kind) => kind === 'osc').length).toBeGreaterThan(0);
    audio.startMusic(); // already playing: no second tune on top
    audio.stopMusic();
    expect(audio.musicPlaying).toBe(false);
    audio.dispose();
  });

  it('does nothing, without throwing, where there is no Web Audio', () => {
    (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
    const audio = new ChessAudio();
    expect(() => ALL.forEach((name) => audio.play(name))).not.toThrow();
    expect(() => audio.startMusic()).not.toThrow();
    expect(audio.musicPlaying).toBe(false);
    expect(() => audio.dispose()).not.toThrow();
  });
});
