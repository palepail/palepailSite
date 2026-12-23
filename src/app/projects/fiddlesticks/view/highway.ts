/**
 * Draws the game: a fingerboard running away into the distance with the violin's four strings
 * along it. Notes come down the string they are played on, marked with the finger to use, and
 * are played as they cross the bright line at the bottom. Under that is a tuner showing how
 * close the note is.
 *
 * Everything decorative here is kept behind and around the notes, never over them: the finger
 * and accidental on each note are always dark text on a light, solid note, whatever else is
 * glowing.
 */
import { Bow, describeBow } from '../engine/bowing';
import { TimedNote } from '../engine/chart';
import { keyLabel } from '../engine/keys';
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
  /** True when notes are played from the computer keyboard: each note then shows its key. */
  keys: boolean;
}

/** One colour per string, G to E. */
export const STRING_COLOURS = ['#f2a541', '#69c267', '#4fa3e8', '#e8588a'];

const RATING_TEXT: Record<Rating, string> = { perfect: 'Perfect', good: 'Good', ok: 'OK', miss: 'Miss' };
const RATING_COLOUR: Record<Rating, string> = { perfect: '#ffe27a', good: '#8fe3a0', ok: '#9cc7ff', miss: '#ff8a8a' };

/** Seconds of music visible on the highway. */
const LOOK_AHEAD = 3.4;
const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';
const INK = '#15101f';
/** How thick each string is drawn at the near end, G (the heaviest) to E. */
const STRING_WIDTH = [3.4, 2.8, 2.2, 1.7];

interface Pop {
  lane: number;
  rating: Rating;
  age: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  colour: string;
  size: number;
}

/** A colour between two hex colours, as a hex colour (so the result can be mixed again). */
function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

const rgba = (hex: string, alpha: number): string => {
  const p = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${p[0]},${p[1]},${p[2]},${alpha})`;
};

/** Lighter and darker versions of each string's colour, worked out once. */
const SHADES = STRING_COLOURS.map((c) => ({ base: c, light: mix(c, '#ffffff', 0.5), pale: mix(c, '#ffffff', 0.78), dark: mix(c, '#000000', 0.38), deep: mix(c, '#0d0a17', 0.7) }));

export class Highway {
  private pops: Pop[] = [];
  private sparks: Spark[] = [];
  /** How brightly each lane is lit, eased towards 1 while its note is in tune. */
  private glow = [0, 0, 0, 0];
  /** A red flash on a lane's pad after a miss. */
  private flash = [0, 0, 0, 0];
  private clock = 0;
  private emit = 0;
  private readonly calm: boolean;

  /**
   * @param places where each note is played (string and finger)
   * @param bows the suggested bow stroke for each note, or null to leave bowing off the screen
   */
  constructor(
    private readonly notes: readonly TimedNote[],
    private readonly places: readonly (Placement | null)[],
    private readonly bows: readonly Bow[] | null,
  ) {
    // People who ask their system for less motion get no sparks and no shaking strings.
    this.calm = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  /** Draw one frame. `dt` is seconds since the last, for the animations. */
  draw(g: CanvasRenderingContext2D, w: number, h: number, f: Frame, dt: number): void {
    const s = f.session;
    this.clock += dt;

    // ── layout ──
    const tunerH = Math.min(150, h * 0.24);
    const hitY = h - tunerH - 26;
    const topY = Math.max(64, h * 0.1);
    const botW = Math.min(w * 0.94, 600, (hitY - topY) * 1.25);
    const topW = botW * 0.34;
    const cx = w / 2;
    const laneW = botW / 4;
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
    /** Far things are dimmer, as if seen through haze; never so dim that they cannot be read. */
    const haze = (ahead: number): number => 0.35 + 0.65 * Math.min(1, depth(ahead) * 2.2);

    const now = s.time;
    const target = s.target;
    const targetNote = target >= 0 ? this.notes[target] : null;
    const targetPlace = target >= 0 ? this.places[target] : null;
    const sounding = targetNote !== null && s.judged >= targetNote.t - 0.05;
    const cents = f.pitch !== null && targetNote ? (f.pitch - targetNote.midi) * 100 : null;
    const inTune = cents !== null && Math.abs(cents) <= f.tolerance;

    // ── what just happened ──
    for (const e of s.drain()) {
      const lane = this.places[e.index]?.string ?? 0;
      // One rating at a time over each pad: an older one makes way.
      for (const p of this.pops) if (p.lane === lane) p.age = Math.max(p.age, 0.62);
      this.pops.push({ lane, rating: e.rating, age: 0 });
      if (e.rating === 'miss') this.flash[lane] = 1;
      else if (!this.calm) this.burst(cx + (lane - 1.5) * laneW, hitY, e.rating === 'perfect' ? 16 : 8, e.rating === 'perfect' ? '#ffe27a' : SHADES[lane].light);
    }
    this.pops = this.pops.filter((p) => (p.age += dt) < 0.9);
    for (let lane = 0; lane < 4; lane++) {
      const lit = sounding && targetPlace?.string === lane && inTune && !f.paused;
      this.glow[lane] += ((lit ? 1 : 0) - this.glow[lane]) * Math.min(1, dt * 12);
      this.flash[lane] = Math.max(0, this.flash[lane] - dt * 3);
      // A steady trickle of sparks from the pad while the note is held in tune.
      if (lit && !this.calm) {
        this.emit += dt * 34;
        while (this.emit >= 1) {
          this.emit--;
          this.burst(cx + (lane - 1.5) * laneW + (Math.random() - 0.5) * laneW * 0.5, hitY, 1, SHADES[lane].pale);
        }
      }
    }

    // ── backdrop: a dark hall with a soft light behind the far end of the fingerboard ──
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b1533');
    bg.addColorStop(0.6, '#110d20');
    bg.addColorStop(1, '#0a0814');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const halo = g.createRadialGradient(cx, topY, 0, cx, topY, Math.max(w, h) * 0.55);
    halo.addColorStop(0, 'rgba(138,108,220,0.30)');
    halo.addColorStop(0.45, 'rgba(90,70,170,0.10)');
    halo.addColorStop(1, 'rgba(90,70,170,0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, w, hitY + 30);

    // ── the fingerboard ──
    const board = (): void => {
      g.beginPath();
      g.moveTo(cx - topW / 2, topY);
      g.lineTo(cx + topW / 2, topY);
      g.lineTo(cx + botW / 2, hitY);
      g.lineTo(cx - botW / 2, hitY);
      g.closePath();
    };
    board();
    const wood = g.createLinearGradient(0, topY, 0, hitY);
    wood.addColorStop(0, '#120e1e');
    wood.addColorStop(1, '#231b3a');
    g.fillStyle = wood;
    g.fill();
    // A sheen across the board, brightest down the middle, as polished ebony has.
    const sheen = g.createLinearGradient(cx - botW / 2, 0, cx + botW / 2, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.05)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen;
    board();
    g.fill();

    // Each lane carries a hint of its string's colour; the lane to play is brighter, and lights
    // right up while its note is in tune.
    for (let lane = 0; lane < 4; lane++) {
      const wanted = targetPlace?.string === lane;
      const alpha = 0.035 + (wanted ? 0.07 : 0) + this.glow[lane] * 0.2;
      const beam = g.createLinearGradient(0, topY, 0, hitY);
      beam.addColorStop(0, rgba(STRING_COLOURS[lane], alpha * 0.2));
      beam.addColorStop(1, rgba(STRING_COLOURS[lane], alpha));
      g.fillStyle = beam;
      g.beginPath();
      g.moveTo(cx + (lane - 2) * (topW / 4), topY);
      g.lineTo(cx + (lane - 1) * (topW / 4), topY);
      g.lineTo(cx + (lane - 1) * laneW, hitY);
      g.lineTo(cx + (lane - 2) * laneW, hitY);
      g.closePath();
      g.fill();
    }

    // Beat lines, brighter on the first beat of each bar, fading into the distance.
    if (f.beat > 0.05) {
      const first = Math.ceil(now / f.beat);
      for (let b = first; b * f.beat - now < LOOK_AHEAD; b++) {
        const ahead = b * f.beat - now;
        const y = yAt(ahead);
        const half = widthAt(ahead) / 2;
        const barStart = (((b + Math.round(f.pickup)) % f.beatsPerBar) + f.beatsPerBar) % f.beatsPerBar === 0;
        g.strokeStyle = `rgba(255,255,255,${(barStart ? 0.3 : 0.09) * haze(ahead)})`;
        g.lineWidth = barStart ? 2 : 1;
        g.beginPath();
        g.moveTo(cx - half, y);
        g.lineTo(cx + half, y);
        g.stroke();
      }
    }

    // Lane dividers and the edges of the board.
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.strokeStyle = 'rgba(255,255,255,0.07)';
      g.beginPath();
      g.moveTo(cx + (i - 2) * (topW / 4), topY);
      g.lineTo(cx + (i - 2) * laneW, hitY);
      g.stroke();
    }
    for (const side of [-1, 1]) {
      const rail = g.createLinearGradient(0, topY, 0, hitY);
      rail.addColorStop(0, 'rgba(255,211,107,0.05)');
      rail.addColorStop(1, 'rgba(255,211,107,0.75)');
      g.strokeStyle = rail;
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(cx + (side * topW) / 2, topY);
      g.lineTo(cx + (side * botW) / 2, hitY);
      g.stroke();
    }

    // The strings themselves, one down the middle of each lane; the one being played shakes.
    for (let lane = 0; lane < 4; lane++) {
      const shake = this.calm ? 0 : this.glow[lane];
      const x0 = cx + (lane - 1.5) * (topW / 4);
      const x1 = cx + (lane - 1.5) * laneW;
      const wide = STRING_WIDTH[lane];
      const line = g.createLinearGradient(0, topY, 0, hitY);
      line.addColorStop(0, rgba(STRING_COLOURS[lane], 0.25));
      line.addColorStop(1, rgba(STRING_COLOURS[lane], 0.55 + this.glow[lane] * 0.45));
      g.strokeStyle = line;
      g.lineWidth = wide * (0.8 + this.glow[lane] * 0.5);
      g.lineCap = 'round';
      g.beginPath();
      const steps = shake > 0.02 ? 14 : 1;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        // A standing wave: still at both ends, widest in the middle.
        const wobble = shake > 0.02 ? Math.sin(Math.PI * t) * Math.sin(this.clock * 46 + lane) * shake * (2 + wide) : 0;
        const x = x0 + (x1 - x0) * t + wobble * (0.3 + 0.7 * t);
        const y = topY + (hitY - topY) * t;
        if (k === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.lineCap = 'butt';

    // ── the line where notes are played, and a pad for each string (under the notes, so a note
    //    arriving keeps its label) ──
    const strip = g.createLinearGradient(0, hitY - 16, 0, hitY + 10);
    strip.addColorStop(0, 'rgba(255,255,255,0)');
    strip.addColorStop(0.62, 'rgba(255,255,255,0.16)');
    strip.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = strip;
    g.fillRect(cx - botW / 2, hitY - 16, botW, 26);
    const edge = g.createLinearGradient(cx - botW / 2, 0, cx + botW / 2, 0);
    edge.addColorStop(0, 'rgba(255,255,255,0.15)');
    edge.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    edge.addColorStop(1, 'rgba(255,255,255,0.15)');
    g.fillStyle = edge;
    g.fillRect(cx - botW / 2, hitY - 1.5, botW, 3);

    for (let lane = 0; lane < 4; lane++) {
      const x = cx + (lane - 1.5) * laneW;
      const wanted = targetPlace?.string === lane;
      const lit = this.glow[lane];
      const shade = SHADES[lane];
      const padW = laneW * 0.88;
      const padY = hitY - 3;
      // A pool of light around a pad that is being played in tune.
      if (lit > 0.02) {
        const pool = g.createRadialGradient(x, padY + 10, 0, x, padY + 10, laneW * 0.9);
        pool.addColorStop(0, rgba(STRING_COLOURS[lane], 0.55 * lit));
        pool.addColorStop(1, rgba(STRING_COLOURS[lane], 0));
        g.fillStyle = pool;
        g.fillRect(x - laneW, padY - laneW * 0.6, laneW * 2, laneW * 1.4);
      }
      const face = g.createLinearGradient(0, padY, 0, padY + 26);
      face.addColorStop(0, lit > 0.5 ? shade.light : mix(shade.deep, shade.base, 0.25 + (wanted ? 0.25 : 0) + lit * 0.5));
      face.addColorStop(1, lit > 0.5 ? shade.base : mix(shade.deep, shade.base, 0.08 + (wanted ? 0.18 : 0) + lit * 0.4));
      g.fillStyle = face;
      roundRect(g, x - padW / 2, padY, padW, 26, 9);
      g.fill();
      if (this.flash[lane] > 0) {
        g.fillStyle = `rgba(255,90,90,${this.flash[lane] * 0.55})`;
        roundRect(g, x - padW / 2, padY, padW, 26, 9);
        g.fill();
      }
      g.lineWidth = wanted ? 2.5 : 1.5;
      g.strokeStyle = wanted ? '#ffffff' : shade.base;
      roundRect(g, x - padW / 2, padY, padW, 26, 9);
      g.stroke();
      g.fillStyle = lit > 0.5 ? INK : '#f4eefc';
      g.font = `800 15px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(STRINGS[lane].name, x, padY + 14);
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
        const shade = SHADES[place.string];
        const missed = result.rating === 'miss';
        const lane = place.string;
        const x0 = laneX(lane, a0);
        const x1 = laneX(lane, a1);
        const y0 = yAt(a0);
        const y1 = yAt(a1);
        const isTarget = i === target;
        const playing = isTarget && startAhead <= 0 && this.glow[lane] > 0.3;

        if (pass === 'tails') {
          // The tail: how long to hold the note. A ribbon, lighter down its middle.
          const half0 = (widthAt(a0) / 4) * 0.34;
          const half1 = (widthAt(a1) / 4) * 0.34;
          const body = g.createLinearGradient(0, y1, 0, y0);
          if (missed) {
            body.addColorStop(0, 'rgba(74,68,96,0.25)');
            body.addColorStop(1, 'rgba(74,68,96,0.45)');
          } else {
            body.addColorStop(0, rgba(STRING_COLOURS[lane], 0.5 * haze(a1)));
            body.addColorStop(1, playing ? shade.light : rgba(STRING_COLOURS[lane], 0.92 * haze(a0)));
          }
          g.fillStyle = body;
          g.beginPath();
          g.moveTo(x1 - half1, y1);
          g.lineTo(x1 + half1, y1);
          g.lineTo(x0 + half0, y0);
          g.lineTo(x0 - half0, y0);
          g.closePath();
          g.fill();
          if (!missed) {
            g.fillStyle = `rgba(255,255,255,${playing ? 0.5 : 0.22 * haze(a0)})`;
            g.beginPath();
            g.moveTo(x1 - half1 * 0.3, y1);
            g.lineTo(x1 + half1 * 0.3, y1);
            g.lineTo(x0 + half0 * 0.3, y0);
            g.lineTo(x0 - half0 * 0.3, y0);
            g.closePath();
            g.fill();
          }
          continue;
        }

        // The head, with the finger to use (or the note name above first position).
        if (startAhead < -0.02) continue;
        const r = Math.max(7, (widthAt(a0) / 4) * 0.42);
        const fade = missed ? 0.5 : haze(a0);
        g.globalAlpha = fade;
        // A shadow on the board gives the note some height.
        g.fillStyle = 'rgba(0,0,0,0.4)';
        g.beginPath();
        g.ellipse(x0, y0 + r * 0.42, r * 0.95, r * 0.5, 0, 0, Math.PI * 2);
        g.fill();
        // The next note to play gets a slow pulsing ring, so the eye finds it at once.
        if (isTarget && !this.calm) {
          const pulse = 0.5 + 0.5 * Math.sin(this.clock * 6);
          g.strokeStyle = `rgba(255,255,255,${0.25 + pulse * 0.3})`;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(x0, y0, r + 5 + pulse * 3, 0, Math.PI * 2);
          g.stroke();
        }
        const ball = g.createRadialGradient(x0 - r * 0.35, y0 - r * 0.4, r * 0.1, x0, y0, r);
        if (missed) {
          ball.addColorStop(0, '#6a6384');
          ball.addColorStop(1, '#3f3a55');
        } else {
          ball.addColorStop(0, shade.pale);
          ball.addColorStop(0.55, shade.light);
          ball.addColorStop(1, shade.base);
        }
        g.fillStyle = ball;
        g.beginPath();
        g.arc(x0, y0, r, 0, Math.PI * 2);
        g.fill();
        g.lineWidth = isTarget ? 3 : 1.5;
        g.strokeStyle = isTarget ? '#ffffff' : shade.dark;
        g.stroke();
        g.globalAlpha = 1;

        if (r > 9) {
          g.fillStyle = INK;
          g.textBaseline = 'middle';
          if (place.shifted) {
            // Above first position: the note itself.
            g.font = `800 ${Math.round(r * 0.78)}px ${FONT}`;
            g.textAlign = 'center';
            g.fillText(spelled(place), x0, y0 + 1);
          } else if (place.digit === 0) {
            g.font = `800 ${Math.round(r * 1.05)}px ${FONT}`;
            g.textAlign = 'center';
            g.fillText('0', x0, y0 + 1);
          } else {
            // The finger, and beside it whether its note is flat, natural or sharp: that is what
            // says where on the string the finger goes.
            g.font = `800 ${Math.round(r * 1.05)}px ${FONT}`;
            g.textAlign = 'right';
            g.fillText(String(place.digit), x0 + r * 0.12, y0 + 1);
            g.font = `800 ${Math.round(r * 0.78)}px ${FONT}`;
            g.textAlign = 'left';
            g.fillText(place.accidental, x0 + r * 0.14, y0 - r * 0.12);
          }
        }

        // Playing from the keyboard: the key for this note, on the other side from the bow mark.
        if (f.keys && r > 11) {
          const key = keyLabel(place.string, place.semis);
          if (key) {
            const k = Math.max(15, Math.min(24, r * 0.9));
            const kx = x0 + r + 6;
            g.fillStyle = 'rgba(0,0,0,0.45)';
            roundRect(g, kx, y0 - k / 2 + 2, k, k, 4);
            g.fill();
            g.fillStyle = '#f4eefc';
            roundRect(g, kx, y0 - k / 2, k, k, 4);
            g.fill();
            g.fillStyle = INK;
            g.font = `800 ${Math.round(k * 0.68)}px ${FONT}`;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(key, kx + k / 2, y0 + 1);
          }
        }

        // The bow stroke, in the signs printed music uses: a bracket for down, a V for up.
        const bow = this.bows?.[i];
        if (bow && r > 11) {
          const size = Math.min(13, r * 0.6);
          // Beside the note, not above it: above is where the next note is coming from.
          const bx = x0 - r - size * 0.55 - 6;
          const by = y0 + size / 2;
          g.lineJoin = 'miter';
          const mark = (): void => {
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
          };
          // A dark edge first, so the sign reads on a lit lane as well as a dark one.
          g.strokeStyle = 'rgba(13,10,23,0.75)';
          g.lineWidth = (bow.hooked ? 1.5 : 2.5) + 2.5;
          mark();
          g.strokeStyle = isTarget ? '#ffffff' : 'rgba(244,238,252,0.85)';
          g.lineWidth = bow.hooked ? 1.5 : 2.5;
          mark();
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

    // ── sparks, drawn as light ──
    if (this.sparks.length) {
      g.globalCompositeOperation = 'lighter';
      for (const p of this.sparks) {
        p.life -= dt;
        p.vy += 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const a = Math.max(0, p.life / p.max);
        g.globalAlpha = a;
        g.fillStyle = p.colour;
        g.beginPath();
        g.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      this.sparks = this.sparks.filter((p) => p.life > 0);
    }

    // Ratings popping up from the pads.
    for (const p of this.pops) {
      const x = cx + (p.lane - 1.5) * laneW;
      const t = p.age / 0.9;
      // Lands a little big, then settles.
      const scale = 1 + Math.max(0, 0.35 - p.age * 2.4);
      g.globalAlpha = Math.max(0, 1 - t * t);
      g.font = `800 ${Math.round((w < 480 ? 17 : 22) * scale)}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      const y = hitY - 30 - p.age * 44;
      g.lineWidth = 5;
      g.strokeStyle = 'rgba(13,10,23,0.85)';
      g.strokeText(RATING_TEXT[p.rating], x, y);
      g.fillStyle = RATING_COLOUR[p.rating];
      g.fillText(RATING_TEXT[p.rating], x, y);
    }
    g.globalAlpha = 1;

    // ── top: title, score, progress ──
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#b9aed2';
    g.font = `600 14px ${FONT}`;
    const titleX = w < 560 ? 60 : 20;
    g.fillText(clip(g, f.title, w - titleX - 150), titleX, 30);
    g.textAlign = 'right';
    g.fillStyle = '#fff6d8';
    g.font = `800 24px ${FONT}`;
    g.fillText(String(s.score), w - 18, 34);
    if (s.combo > 1) {
      // The streak grows and warms as it builds.
      const heat = Math.min(1, s.combo / 30);
      g.fillStyle = mix('#ffd36b', '#ff8a4a', heat);
      g.font = `800 ${Math.round(14 + heat * 5)}px ${FONT}`;
      g.fillText(`${s.combo} in a row`, w - 18, 56);
    }
    const progress = Math.max(0, Math.min(1, s.length > 0 ? s.time / s.length : 0));
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.fillRect(0, 0, w, 5);
    const bar = g.createLinearGradient(0, 0, w, 0);
    bar.addColorStop(0, '#ffb24a');
    bar.addColorStop(1, '#ffe27a');
    g.fillStyle = bar;
    g.fillRect(0, 0, w * progress, 5);

    // ── tuner strip ──
    const ty = h - tunerH;
    const panel = g.createLinearGradient(0, ty, 0, h);
    panel.addColorStop(0, '#171228');
    panel.addColorStop(1, '#0d0a18');
    g.fillStyle = panel;
    g.fillRect(0, ty, w, tunerH);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, ty, w, 1);

    const gaugeW = Math.min(w - 40, 420);
    const gx = cx - gaugeW / 2;
    const gy = ty + tunerH * 0.62;
    const span = 60; // cents either side of the middle
    // Target note and how to play it.
    if (targetNote && targetPlace) {
      g.textAlign = 'center';
      g.fillStyle = SHADES[targetPlace.string].light;
      g.font = `800 ${Math.round(Math.min(34, tunerH * 0.26))}px ${FONT}`;
      // Spelled as the finger reads it (A♭ under the first finger on G, not G♯).
      g.fillText(spelled(targetPlace) + (Math.floor(Math.round(targetNote.midi) / 12) - 1), cx, ty + tunerH * 0.3);
      g.fillStyle = '#cfc6e6';
      g.font = `500 13px ${FONT}`;
      const bow = this.bows?.[target];
      const key = f.keys ? keyLabel(targetPlace.string, targetPlace.semis) : '';
      g.fillText((key ? `key ${key} · ` : '') + describePlacement(targetPlace) + (bow ? ' · ' + describeBow(bow) : ''), cx, ty + tunerH * 0.3 + 18);
    }
    // The gauge: a green band for "in tune", ticks every 20 cents, a needle for where the player is.
    g.fillStyle = 'rgba(255,255,255,0.09)';
    roundRect(g, gx, gy - 6, gaugeW, 12, 6);
    g.fill();
    const band = (f.tolerance / span) * (gaugeW / 2);
    const green = g.createLinearGradient(cx - band, 0, cx + band, 0);
    green.addColorStop(0, 'rgba(105,194,103,0.35)');
    green.addColorStop(0.5, 'rgba(143,227,160,0.85)');
    green.addColorStop(1, 'rgba(105,194,103,0.35)');
    g.fillStyle = green;
    roundRect(g, cx - band, gy - 6, band * 2, 12, 6);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (let c = -40; c <= 40; c += 20) g.fillRect(cx + (c / span) * (gaugeW / 2) - 0.5, gy - (c === 0 ? 10 : 6), 1, c === 0 ? 20 : 12);
    g.fillStyle = '#b9aed2';
    g.font = `500 12px ${FONT}`;
    g.textAlign = 'left';
    g.fillText('flat', gx, gy + 26);
    g.textAlign = 'right';
    g.fillText('sharp', gx + gaugeW, gy + 26);
    g.textAlign = 'center';
    if (cents !== null && Math.abs(cents) <= 250) {
      const nx = cx + (Math.max(-span, Math.min(span, cents)) / span) * (gaugeW / 2);
      const colour = inTune ? '#8fe3a0' : '#ff9a6b';
      const aura = g.createRadialGradient(nx, gy, 0, nx, gy, 26);
      aura.addColorStop(0, rgba(inTune ? '#8fe3a0' : '#ff9a6b', 0.5));
      aura.addColorStop(1, rgba(inTune ? '#8fe3a0' : '#ff9a6b', 0));
      g.fillStyle = aura;
      g.fillRect(nx - 26, gy - 26, 52, 52);
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(nx, gy - 17);
      g.lineTo(nx + 8, gy + 12);
      g.lineTo(nx - 8, gy + 12);
      g.closePath();
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = colour;
      g.font = `700 13px ${FONT}`;
      g.fillText(inTune ? 'in tune' : Math.abs(cents) > span ? (cents > 0 ? 'too high' : 'too low') : `${Math.abs(Math.round(cents))} cents ${cents > 0 ? 'sharp' : 'flat'}`, cx, gy + 26);
    } else if (f.pitch !== null && targetNote) {
      g.fillStyle = '#ff9a6b';
      g.font = `600 13px ${FONT}`;
      g.fillText(`hearing ${noteName(f.pitch)}`, cx, gy + 26);
    } else if (f.keys) {
      g.fillStyle = '#8a80a6';
      g.font = `500 13px ${FONT}`;
      g.fillText('hold the key shown · Shift plays it sharp', cx, gy + 26);
    } else if (!f.watching) {
      g.fillStyle = '#8a80a6';
      g.font = `500 13px ${FONT}`;
      g.fillText(f.level > 0.01 ? 'no clear note' : 'listening…', cx, gy + 26);
    }

    // ── messages over the highway ──
    const say = (text: string, size: number, y: number, colour = '#ffffff'): void => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 ${size}px ${FONT}`;
      g.lineWidth = 7;
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(13,10,23,0.9)';
      g.strokeText(text, cx, y);
      g.fillStyle = colour;
      g.fillText(text, cx, y);
      g.textBaseline = 'alphabetic';
    };
    const mid = (topY + hitY) / 2;
    if (f.paused) {
      g.fillStyle = 'rgba(10,8,20,0.55)';
      g.fillRect(0, 0, w, ty);
      say('Paused', 38, mid);
    } else if (now < -0.05 && f.beat > 0) {
      const left = Math.ceil(-now / f.beat);
      if (left <= f.beatsPerBar) {
        // Each count lands big and shrinks over its beat.
        const into = 1 - (-now / f.beat - (left - 1));
        say(String(left), Math.round(84 * (this.calm ? 1 : 1.25 - into * 0.25)), mid, '#ffd36b');
      } else say('Get ready', 34, mid);
    } else if (s.waiting) say('Play the note to go on', w < 480 ? 20 : 26, topY + 30, '#ffd36b');
  }

  /** Throw `count` sparks up from a point on the play line. */
  private burst(x: number, y: number, count: number, colour: string): void {
    if (this.sparks.length > 220) return;
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
      const speed = 90 + Math.random() * 230;
      const life = 0.35 + Math.random() * 0.45;
      this.sparks.push({ x, y: y - 2, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, colour, size: 1.6 + Math.random() * 2.2 });
    }
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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
