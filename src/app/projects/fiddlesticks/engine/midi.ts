/**
 * Reading and writing Standard MIDI Files (.mid): only what a melody needs. Notes come out with
 * their position and length in beats (quarter notes), so tempo changes inside a file do not
 * distort the rhythm; the file's first tempo is kept as the tune's speed.
 */

export interface MidiNote {
  midi: number;
  /** Start, in quarter-note beats from the beginning of the file. */
  beat: number;
  /** Length in beats. */
  beats: number;
  velocity: number;
  /** 0–15. Channel 9 is percussion. */
  channel: number;
}

export interface MidiTrack {
  name: string;
  notes: MidiNote[];
}

export interface MidiFile {
  format: number;
  /** Ticks per quarter note. */
  division: number;
  /** Beats per minute from the first tempo event (120 when the file has none). */
  bpm: number;
  /** Top number of the first time signature (4 when the file has none). */
  beatsPerBar: number;
  tracks: MidiTrack[];
}

class Reader {
  pos = 0;
  constructor(private readonly bytes: Uint8Array) {}

  get left(): number {
    return this.bytes.length - this.pos;
  }
  u8(): number {
    if (this.pos >= this.bytes.length) throw new Error('MIDI file ends early');
    return this.bytes[this.pos++];
  }
  u16(): number {
    return (this.u8() << 8) | this.u8();
  }
  u32(): number {
    return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0;
  }
  text(n: number): string {
    let out = '';
    for (let i = 0; i < n; i++) out += String.fromCharCode(this.u8());
    return out;
  }
  /** Variable-length quantity: seven bits a byte, top bit set on all but the last. */
  vlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      value = (value << 7) | (b & 0x7f);
      if (!(b & 0x80)) return value;
    }
    return value;
  }
  skip(n: number): void {
    this.pos += n;
  }
}

/** Parse a .mid file. Throws with a readable message if it is not one this reader handles. */
export function parseMidi(data: ArrayBuffer | Uint8Array): MidiFile {
  const r = new Reader(data instanceof Uint8Array ? data : new Uint8Array(data));
  if (r.left < 14 || r.text(4) !== 'MThd') throw new Error('Not a MIDI file');
  const headerLength = r.u32();
  const format = r.u16();
  const trackCount = r.u16();
  const division = r.u16();
  r.skip(headerLength - 6);
  if (division & 0x8000) throw new Error('MIDI files timed in frames per second are not supported');
  if (division === 0) throw new Error('MIDI file has no time division');

  let bpm = 0;
  let beatsPerBar = 0;
  const tracks: MidiTrack[] = [];

  for (let t = 0; t < trackCount && r.left >= 8; t++) {
    const id = r.text(4);
    const length = r.u32();
    const end = Math.min(r.pos + length, r.pos + r.left);
    if (id !== 'MTrk') {
      r.pos = end;
      continue;
    }
    const track: MidiTrack = { name: '', notes: [] };
    /** Notes sounding now, by channel and pitch, waiting for their note-off. */
    const open = new Map<number, { tick: number; velocity: number }[]>();
    let tick = 0;
    let status = 0;
    while (r.pos < end) {
      tick += r.vlq();
      let b = r.u8();
      if (b < 0x80) {
        // Running status: this byte is data for the previous kind of event.
        if (!status) throw new Error('MIDI track is malformed');
        r.pos--;
        b = status;
      } else if (b < 0xf0) status = b;

      if (b === 0xff) {
        const type = r.u8();
        const len = r.vlq();
        if (type === 0x51 && len === 3) {
          const micros = (r.u8() << 16) | (r.u8() << 8) | r.u8();
          if (!bpm && micros > 0) bpm = 60_000_000 / micros;
        } else if (type === 0x58 && len >= 2) {
          const top = r.u8();
          if (!beatsPerBar) beatsPerBar = top;
          r.skip(len - 1);
        } else if (type === 0x03) track.name = r.text(len).trim();
        else r.skip(len);
        if (type === 0x2f) break;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        r.skip(r.vlq());
        continue;
      }
      const kind = b & 0xf0;
      const channel = b & 0x0f;
      if (kind === 0xc0 || kind === 0xd0) {
        r.skip(1);
        continue;
      }
      const d1 = r.u8();
      const d2 = r.u8();
      const key = channel * 128 + d1;
      if (kind === 0x90 && d2 > 0) {
        const list = open.get(key) ?? [];
        list.push({ tick, velocity: d2 });
        open.set(key, list);
      } else if (kind === 0x80 || kind === 0x90) {
        const started = open.get(key)?.shift();
        if (started && tick > started.tick) {
          track.notes.push({ midi: d1, beat: started.tick / division, beats: (tick - started.tick) / division, velocity: started.velocity, channel });
        }
      }
    }
    r.pos = end;
    track.notes.sort((a, b) => a.beat - b.beat || b.midi - a.midi);
    tracks.push(track);
  }
  if (!tracks.some((t) => t.notes.length)) throw new Error('This MIDI file has no notes in it');
  return { format, division, bpm: bpm || 120, beatsPerBar: beatsPerBar || 4, tracks };
}

export interface MidiTune {
  title: string;
  bpm: number;
  beatsPerBar: number;
  notes: { midi: number; beat: number; beats: number }[];
}

/** Write a one-track .mid file (format 0, 480 ticks a beat, the violin as its instrument). */
export function writeMidi(tune: MidiTune): Uint8Array {
  const DIVISION = 480;
  const out: number[] = [];
  const vlq = (value: number): number[] => {
    const bytes = [value & 0x7f];
    while ((value >>= 7) > 0) bytes.unshift((value & 0x7f) | 0x80);
    return bytes;
  };
  const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0x7f);

  type Event = { tick: number; order: number; bytes: number[] };
  const events: Event[] = [];
  const name = text(tune.title);
  events.push({ tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(name.length), ...name] });
  const micros = Math.round(60_000_000 / tune.bpm);
  events.push({ tick: 0, order: 0, bytes: [0xff, 0x51, 3, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff] });
  events.push({ tick: 0, order: 0, bytes: [0xff, 0x58, 4, tune.beatsPerBar, 2, 24, 8] });
  events.push({ tick: 0, order: 0, bytes: [0xc0, 40] });
  for (const n of tune.notes) {
    const on = Math.round(n.beat * DIVISION);
    const off = Math.max(on + 1, Math.round((n.beat + n.beats) * DIVISION));
    events.push({ tick: on, order: 2, bytes: [0x90, n.midi, 88] });
    // Offs sort before ons at the same tick, so a repeated note ends before it starts again.
    events.push({ tick: off, order: 1, bytes: [0x80, n.midi, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track: number[] = [];
  let last = 0;
  for (const e of events) {
    track.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  track.push(0, 0xff, 0x2f, 0);

  const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  out.push(...text('MThd'), ...u32(6), 0, 0, 0, 1, (DIVISION >> 8) & 0xff, DIVISION & 0xff);
  out.push(...text('MTrk'), ...u32(track.length), ...track);
  return new Uint8Array(out);
}
