import { BearAudio } from './audio';

describe('BearAudio', () => {
  beforeEach(() => localStorage.removeItem('bearBrigade.audio'));

  it('stays silent and safe without Web Audio', () => {
    const audio = new BearAudio(() => {
      throw new Error('no audio');
    });
    audio.unlock();
    audio.playMusic('march', 3);
    audio.events([{ type: 'volley' }, { type: 'kill', x: 0, y: 0, big: true }, { type: 'won' }]);
    audio.duck(true);
    audio.dispose();
  });

  it('remembers the sound and music settings', () => {
    const audio = new BearAudio(() => {
      throw new Error('no audio');
    });
    expect(audio.sound).toBe(true);
    audio.setMusic(false);
    audio.dispose();
    const again = new BearAudio();
    expect(again.music).toBe(false);
    expect(again.sound).toBe(true);
    again.dispose();
  });
});
