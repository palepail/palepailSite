/**
 * Draws the game: four lanes, one for each string, running away into the distance. Notes come
 * down the lane of the string they are played on, marked with the finger to use, and are played
 * as they cross the line at the bottom. Under that is a tuner showing how close the note is.
 */
import { Bow, describeBow } from '../engine/bowing';
import { TimedNote } from '../engine/chart';
import { noteName } from '../engine/pitch';
import { Rating, Session } from '../engine/session';
import { Placement, STRINGS, describePlacement, spelled } from '../engine/violin';

export interface Frame {
  session: Session;
  title: string;
  /** Seconds per beat at the speed being played, for the beat lines. */
  beat: number;
  beatsPerBar: number;
  /** Where in the bar the first note falls, in beats. */
  pickup: number;
  /** What is being heard (fractional MIDI), or null. */
  pitch: number | null;
  /** 0–1 microphone level. */
  level: number;
  tolerance: number;
  paused: boolean;
  /** True when the game is playing itself. */
  watching: boolean;
}

/** One colour per string, G to E. */
export const STRING_COLOURS = ['#f2a541', '#69c267', '#4fa3e8', '#e8588a'];

const RATING_TEXT: Record<Rating, string> = {
  perfect: 'Perfect',
  good: 'Good',
  ok: 'OK',
  miss: 'Miss',
};
const RATING_COLOUR: Record<Rating, string> = {
  perfect: '#ffe27a',
  good: '#8fe3a0',
  ok: '#9cc7ff',
  miss: '#ff8a8a',
};

/** Seconds of music visible on the highway. */
const LOOK_AHEAD = 3.4;
const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

interface Pop {
  lane: number;
  rating: Rating;
  age: number;
}

export class Highway {
  private pops: Pop[] = [];
  private glow = [0, 0, 0, 0];

  /**
   * @param places where each note is played (string and finger)
   * @param bows the suggested bow stroke for each note, or null to leave bowing off the screen
   */
  constructor(
    private readonly notes: readonly TimedNote[],
    private readonly places: readonly (Placement | null)[],
    private readonly bows: readonly Bow[] | null,
  ) {}

  /** Draw one frame. `dt` is seconds since the last, for the animations. */
  draw(g: CanvasRenderingContext2D, w: number, h: number, f: Frame, dt: number): void {
    const s = f.session;
    for (const e of s.drain())
      this.pops.push({ lane: this.places[e.index]?.string ?? 0, rating: e.rating, age: 0 });
    this.pops = this.pops.filter((p) => (p.age += dt) < 0.9);

    // ── layout ──
    const tunerH = Math.min(150, h * 0.24);
    const hitY = h - tunerH - 26;
    const topY = Math.max(64, h * 0.1);
    const botW = Math.min(w * 0.94, 600, (hitY - topY) * 1.25);
    const topW = botW * 0.34;
    const cx = w / 2;
    /** 0 at the far end, 1 at the hit line, for a note `ahead` seconds away. */
    const depth = (ahead: number): number => {
      const z = Math.max(0, ahead / LOOK_AHEAD);
      const scale = 1 / (1 + z * 1.9);
      const far = 1 / 2.9;
      return (scale - far) / (1 - far);
    };
    const yAt = (ahead: number): number => topY + (hitY - topY) * depth(ahead);
    const widthAt = (ahead: number): number => topW + (botW - topW) * depth(ahead);
    const laneX = (lane: number, ahead: number): number => cx + (lane - 1.5) * (widthAt(ahead) / 4);

    // ── backdrop ──
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#171226');
    bg.addColorStop(1, '#0d0a17');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // ── highway ──
    g.beginPath();
    g.moveTo(cx - topW / 2, topY);
    g.lineTo(cx + topW / 2, topY);
    g.lineTo(cx + botW / 2, hitY);
    g.lineTo(cx - botW / 2, hitY);
    g.closePath();
    const road = g.createLinearGradient(0, topY, 0, hitY);
    road.addColorStop(0, '#1d1830');
    road.addColorStop(1, '#2a2342');
    g.fillStyle = road;
    g.fill();

    const now = s.time;
    const target = s.target;
    const targetNote = target >= 0 ? this.notes[target] : null;
    const targetPlace = target >= 0 ? this.places[target] : null;
    const sounding = targetNote !== null && s.judged >= targetNote.t - 0.05;
    const cents = f.pitch !== null && targetNote ? (f.pitch - targetNote.midi) * 100 : null;
    const inTune = cents !== null && Math.abs(cents) <= f.tolerance;

    // Beat lines, brighter on the first beat of each bar.
    if (f.beat > 0.05) {
      const first = Math.ceil(now / f.beat);
      for (let b = first; b * f.beat - now < LOOK_AHEAD; b++) {
        const ahead = b * f.beat - now;
        const y = yAt(ahead);
        const half = widthAt(ahead) / 2;
        const barStart =
          (((b + Math.round(f.pickup)) % f.beatsPerBar) + f.beatsPerBar) % f.beatsPerBar === 0;
        g.strokeStyle = barStart ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.08)';
        g.lineWidth = barStart ? 2 : 1;
        g.beginPath();
        g.moveTo(cx - half, y);
        g.lineTo(cx + half, y);
        g.stroke();
      }
    }
    // Lane dividers.
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      g.beginPath();
      g.moveTo(cx + (i - 2) * (topW / 4), topY);
      g.lineTo(cx + (i - 2) * (botW / 4), hitY);
      g.stroke();
    }

    // ── the line where notes are played, and a pad for each string (under the notes, so a note arriving keeps its label) ──
    const laneW = botW / 4;
    for (let lane = 0; lane < 4; lane++) {
      const lit = sounding && targetPlace?.string === lane && inTune;
      this.glow[lane] += ((lit ? 1 : 0) - this.glow[lane]) * Math.min(1, dt * 14);
      const x = cx + (lane - 1.5) * laneW;
      const wanted = targetPlace?.string === lane;
      g.fillStyle = STRING_COLOURS[lane];
      g.globalAlpha = 0.18 + this.glow[lane] * 0.6 + (wanted ? 0.14 : 0);
      roundRect(g, x - laneW * 0.44, hitY - 6, laneW * 0.88, 26, 8);
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = wanted ? 2.5 : 1.5;
      g.strokeStyle = wanted ? '#ffffff' : STRING_COLOURS[lane];
      roundRect(g, x - laneW * 0.44, hitY - 6, laneW * 0.88, 26, 8);
      g.stroke();
      g.fillStyle = '#f4eefc';
      g.font = `700 15px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(STRINGS[lane].name, x, hitY + 8);
    }

    // ── notes, far ones first: every tail, then every head, so a tail never covers a label ──
    for (const pass of ['tails', 'heads'] as const)
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const note = this.notes[i];
        const place = this.places[i];
        if (!place) continue;
        const startAhead = note.t - now;
        const endAhead = note.t + note.d - now;
        if (startAhead > LOOK_AHEAD || endAhead < -0.05) continue;
        const result = s.results[i];
        const a0 = Math.max(0, startAhead);
        const a1 = Math.min(LOOK_AHEAD, endAhead);
        const colour = STRING_COLOURS[place.string];
        const missed = result.rating === 'miss';
        const lane = place.string;
        const half0 = (widthAt(a0) / 4) * 0.34;
        const half1 = (widthAt(a1) / 4) * 0.34;
        const x0 = laneX(lane, a0);
        const x1 = laneX(lane, a1);
        const y0 = yAt(a0);
        const y1 = yAt(a1);

        if (pass === 'tails') {
          // The tail: how long to hold the note.
          g.globalAlpha = missed ? 0.25 : 0.85;
          g.fillStyle = colour;
          g.beginPath();
          g.moveTo(x1 - half1, y1);
          g.lineTo(x1 + half1, y1);
          g.lineTo(x0 + half0, y0);
          g.lineTo(x0 - half0, y0);
          g.closePath();
          g.fill();
          g.globalAlpha = 1;
          continue;
        }

        // The head, with the finger to use (or the note name above first position).
        if (startAhead >= -0.02) {
          const r = Math.max(7, (widthAt(a0) / 4) * 0.42);
          g.beginPath();
          g.arc(x0, y0, r, 0, Math.PI * 2);
          g.fillStyle = missed ? '#4a4460' : colour;
          g.fill();
          g.lineWidth = i === target ? 3 : 1.5;
          g.strokeStyle = i === target ? '#ffffff' : 'rgba(0,0,0,0.45)';
          g.stroke();
          if (r > 9) {
            g.fillStyle = '#15101f';
            g.textBaseline = 'middle';
            if (place.shifted) {
              // Above first position: the note itself.
              g.font = `700 ${Math.round(r * 0.78)}px ${FONT}`;
              g.textAlign = 'center';
              g.fillText(spelled(place), x0, y0 + 1);
            } else if (place.digit === 0) {
              g.font = `700 ${Math.round(r * 1.05)}px ${FONT}`;
              g.textAlign = 'center';
              g.fillText('0', x0, y0 + 1);
            } else {
              // The finger, and beside it whether its note is flat, natural or sharp: that is what
              // says where on the string the finger goes.
              g.font = `700 ${Math.round(r * 1.05)}px ${FONT}`;
              g.textAlign = 'right';
              g.fillText(String(place.digit), x0 + r * 0.12, y0 + 1);
              g.font = `700 ${Math.round(r * 0.78)}px ${FONT}`;
              g.textAlign = 'left';
              g.fillText(place.accidental, x0 + r * 0.14, y0 - r * 0.12);
            }
          }
          // The bow stroke, in the signs printed music uses: a bracket for down, a V for up.
          const bow = this.bows?.[i];
          if (bow && r > 11) {
            const size = Math.min(13, r * 0.6);
            // Beside the note, not above it: above is where the next note is coming from.
            const bx = x0 - r - size * 0.55 - 5;
            const by = y0 + size / 2;
            g.strokeStyle = i === target ? '#ffffff' : 'rgba(244,238,252,0.8)';
            g.lineWidth = bow.hooked ? 1.5 : 2.5;
            g.lineJoin = 'miter';
            g.beginPath();
            if (bow.dir === 'down') {
              g.moveTo(bx - size * 0.55, by);
              g.lineTo(bx - size * 0.55, by - size);
              g.lineTo(bx + size * 0.55, by - size);
              g.lineTo(bx + size * 0.55, by);
            } else {
              g.moveTo(bx - size * 0.55, by - size);
              g.lineTo(bx, by);
              g.lineTo(bx + size * 0.55, by - size);
            }
            g.stroke();
            // A lift before the stroke is the comma printed music uses for a breath.
            if (bow.retake) {
              g.fillStyle = '#ffd36b';
              g.font = `800 ${Math.round(size * 1.6)}px ${FONT}`;
              g.textAlign = 'center';
              g.textBaseline = 'alphabetic';
              g.fillText(',', bx - size * 1.1, by - size * 0.1);
            }
          }
        }
      }

    // Ratings popping up from the pads.
    for (const p of this.pops) {
      const x = cx + (p.lane - 1.5) * laneW;
      g.globalAlpha = Math.max(0, 1 - p.age / 0.9);
      g.fillStyle = RATING_COLOUR[p.rating];
      g.font = `800 ${w < 480 ? 17 : 21}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillText(RATING_TEXT[p.rating], x, hitY - 22 - p.age * 46);
    }
    g.globalAlpha = 1;

    // ── top: title, score, progress ──
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#b9aed2';
    g.font = `600 14px ${FONT}`;
    const titleX = w < 560 ? 60 : 20;
    g.fillText(clip(g, f.title, w - titleX - 150), titleX, 28);
    g.textAlign = 'right';
    g.fillStyle = '#fff6d8';
    g.font = `800 22px ${FONT}`;
    g.fillText(String(s.score), w - 18, 30);
    if (s.combo > 1) {
      g.fillStyle = '#ffd36b';
      g.font = `700 14px ${FONT}`;
      g.fillText(`${s.combo} in a row`, w - 18, 50);
    }
    const progress = Math.max(0, Math.min(1, s.length > 0 ? s.time / s.length : 0));
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, 0, w, 4);
    g.fillStyle = '#ffd36b';
    g.fillRect(0, 0, w * progress, 4);

    // ── tuner strip ──
    const ty = h - tunerH;
    g.fillStyle = '#120e1f';
    g.fillRect(0, ty, w, tunerH);
    g.strokeStyle = 'rgba(255,255,255,0.1)';
    g.beginPath();
    g.moveTo(0, ty + 0.5);
    g.lineTo(w, ty + 0.5);
    g.stroke();

    const gaugeW = Math.min(w - 40, 420);
    const gx = cx - gaugeW / 2;
    const gy = ty + tunerH * 0.62;
    const span = 60; // cents either side of the middle
    // Target note and how to play it.
    if (targetNote && targetPlace) {
      g.textAlign = 'center';
      g.fillStyle = STRING_COLOURS[targetPlace.string];
      g.font = `800 ${Math.round(Math.min(34, tunerH * 0.26))}px ${FONT}`;
      // Spelled as the finger reads it (A♭ under the first finger on G, not G♯).
      g.fillText(spelled(targetPlace) + (Math.floor(Math.round(targetNote.midi) / 12) - 1), cx, ty + tunerH * 0.3);
      g.fillStyle = '#b9aed2';
      g.font = `500 13px ${FONT}`;
      const bow = this.bows?.[target];
      g.fillText(describePlacement(targetPlace) + (bow ? ' · ' + describeBow(bow) : ''), cx, ty + tunerH * 0.3 + 18);
    }
    // The gauge: a green band for "in tune", a needle for where the player is.
    g.fillStyle = 'rgba(255,255,255,0.1)';
    roundRect(g, gx, gy - 5, gaugeW, 10, 5);
    g.fill();
    const band = (f.tolerance / span) * (gaugeW / 2);
    g.fillStyle = 'rgba(105,194,103,0.55)';
    roundRect(g, cx - band, gy - 5, band * 2, 10, 5);
    g.fill();
    g.fillStyle = '#b9aed2';
    g.font = `500 12px ${FONT}`;
    g.textAlign = 'left';
    g.fillText('flat', gx, gy + 24);
    g.textAlign = 'right';
    g.fillText('sharp', gx + gaugeW, gy + 24);
    g.textAlign = 'center';
    if (cents !== null && Math.abs(cents) <= 250) {
      const nx = cx + (Math.max(-span, Math.min(span, cents)) / span) * (gaugeW / 2);
      g.fillStyle = inTune ? '#8fe3a0' : '#ff9a6b';
      g.beginPath();
      g.moveTo(nx, gy - 16);
      g.lineTo(nx + 8, gy + 12);
      g.lineTo(nx - 8, gy + 12);
      g.closePath();
      g.fill();
      g.font = `600 13px ${FONT}`;
      g.fillText(
        inTune
          ? 'in tune'
          : Math.abs(cents) > span
            ? cents > 0
              ? 'too high'
              : 'too low'
            : `${Math.abs(Math.round(cents))} cents ${cents > 0 ? 'sharp' : 'flat'}`,
        cx,
        gy + 24,
      );
    } else if (f.pitch !== null && targetNote) {
      g.fillStyle = '#ff9a6b';
      g.font = `600 13px ${FONT}`;
      g.fillText(`hearing ${noteName(f.pitch)}`, cx, gy + 24);
    } else if (!f.watching) {
      g.fillStyle = '#7d7396';
      g.font = `500 13px ${FONT}`;
      g.fillText(f.level > 0.01 ? 'no clear note' : 'listening…', cx, gy + 24);
    }

    // ── messages over the highway ──
    const say = (text: string, size: number, y: number, colour = '#ffffff'): void => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 ${size}px ${FONT}`;
      g.lineWidth = 6;
      g.strokeStyle = 'rgba(13,10,23,0.85)';
      g.strokeText(text, cx, y);
      g.fillStyle = colour;
      g.fillText(text, cx, y);
      g.textBaseline = 'alphabetic';
    };
    const mid = (topY + hitY) / 2;
    if (f.paused) say('Paused', 38, mid);
    else if (now < -0.05 && f.beat > 0) {
      const left = Math.ceil(-now / f.beat);
      if (left <= f.beatsPerBar) say(String(left), 84, mid, '#ffd36b');
      else say('Get ready', 34, mid);
    } else if (s.waiting) say('Play the note to go on', w < 480 ? 20 : 26, topY + 30, '#ffd36b');
  }
}

function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** `text`, shortened with an ellipsis to fit `max` pixels in the current font. */
function clip(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let out = text;
  while (out.length > 1 && g.measureText(out + '…').width > max) out = out.slice(0, -1);
  return out + '…';
}
