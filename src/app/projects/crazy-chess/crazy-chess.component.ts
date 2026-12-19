import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { normalizeRoomKey } from '../room-code';
import { chooseMove } from './ai';
import { ChessAudio } from './audio';
import { ChessRoom, CrazyChessRooms } from './crazy-chess-rooms.service';
import {
  Color,
  HAND_KINDS,
  K,
  Move,
  NO_RULES,
  RULE_KEYS,
  Rules,
  State,
  captureSquare,
  initialState,
  kingAttacked,
  kingSquare,
  legalMoves,
  moveToString,
  movingPiece,
  other,
  parseMove,
  play,
  replayLenient,
  sameMove,
  sq,
} from './engine/engine';
import { KIND_NAME, PIECE_PATH, describeKinds, kindsOf } from './pieces';
import type { ChessView3D } from './view3d/view3d';

type Mode = 'computer' | 'local' | 'online';
type Level = 'easy' | 'normal' | 'hard';

interface RuleInfo {
  key: keyof Rules;
  name: string;
  text: string;
}

export const RULE_INFO: RuleInfo[] = [
  {
    key: 'merge',
    name: 'Merging',
    text: 'Move a piece onto one of your own (not the king) to combine them. The new piece moves like both.',
  },
  {
    key: 'share',
    name: 'Shared squares',
    text: 'Two of your pieces can stand on one square and still move separately. A capture there takes both.',
  },
  {
    key: 'lives',
    name: 'Two lives',
    text: 'Every piece but the king comes back once after being taken, on its starting square or the nearest free one.',
  },
  {
    key: 'drops',
    name: 'Drops',
    text: 'Pieces you capture go to your hand. Spend a turn to place one on any empty square.',
  },
  {
    key: 'wololo',
    name: 'Wololo',
    text: 'A bishop that ends its move next to enemy pawns converts them: they change sides and march the other way.',
  },
  {
    key: 'frenzy',
    name: 'Frenzy',
    text: 'Every fourth turn of yours, you make two moves.',
  },
  {
    key: 'wrap',
    name: 'Wrap-around',
    text: 'The left and right edges are joined: pieces move off one side and on at the other.',
  },
  {
    key: 'upgrade',
    name: 'Upgrades',
    text: 'A piece that reaches the far rank moves up, once per piece: knight or bishop to rook, rook to queen.',
  },
  {
    key: 'blocked',
    name: 'Moving walls',
    text: 'A few squares in the middle are walled off, and the walls jump to new squares every two turns.',
  },
  {
    key: 'noRepeat',
    name: 'No repeats',
    text: "You can't move a piece you moved on your previous turn.",
  },
];

const LEVELS: Record<Level, { ms: number; depth: number }> = {
  easy: { ms: 120, depth: 2 },
  normal: { ms: 500, depth: 4 },
  hard: { ms: 1500, depth: 6 },
};

interface PieceView {
  id: number;
  color: Color;
  /** Kinds, strongest first. */
  kinds: number[];
  selected: boolean;
  resting: boolean;
  /** Under the lives rule: this piece has already come back once. */
  lastLife: boolean;
}

interface CellView {
  sq: number;
  dark: boolean;
  blocked: boolean;
  /** One piece, or two sharing the square (the later arrival last). */
  pieces: PieceView[];
  label: string;
  /** A move from the selected piece can land here: plain, capture, or onto a friend. */
  target: '' | 'move' | 'capture' | 'friend';
  last: boolean;
  danger: boolean;
  file: string;
  rank: string;
}

@Component({
  selector: 'app-crazy-chess',
  imports: [RouterLink],
  templateUrl: './crazy-chess.component.html',
  styleUrl: './crazy-chess.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CrazyChessComponent implements OnInit, OnDestroy {
  private readonly rooms = inject(CrazyChessRooms);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly ruleInfo = RULE_INFO;
  readonly handKinds = HAND_KINDS;
  readonly paths = PIECE_PATH;
  readonly kindName = KIND_NAME;

  readonly screen = signal<'setup' | 'game'>('setup');
  readonly mode = signal<Mode>('computer');
  readonly level = signal<Level>('normal');
  readonly rules = signal<Rules>({ ...NO_RULES, merge: true, drops: true });
  readonly state = signal<State | null>(null);
  readonly moves = signal<string[]>([]);
  /** The selected piece: its square and which of the (up to two) pieces there. */
  readonly selected = signal<{ sq: number; i: number } | null>(null);
  readonly dropKind = signal<number | null>(null);
  /** Moves to one square that need a choice: merge or share, and/or what to promote to. */
  readonly choice = signal<Move[] | null>(null);
  readonly thinking = signal(false);

  // Online
  readonly code = signal('');
  readonly room = signal<ChessRoom | null>(null);
  readonly joinCode = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly sending = signal(false);
  readonly copied = signal(false);

  private readonly audio = new ChessAudio();
  readonly sound = signal(true);
  readonly music = signal(true);

  /** The animated 3D board, or the flat one. */
  readonly view = signal<'3d' | '2d'>('3d');
  /** A move is being acted out on the 3D board; clicks wait until it has finished. */
  readonly animating = signal(false);
  private readonly stage = viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private view3d: ChessView3D | null = null;
  private resizer: ResizeObserver | null = null;
  /** What the 3D board is showing (or about to show, once its queued animations finish). */
  private shown: { state: State; moves: string[] } | null = null;
  private queue: Promise<void> = Promise.resolve();
  private queued = 0;
  private heardWinner: Color | 'draw' | null = null;
  private heardWarning = '';

  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  /** How many entries the room's move list has, including any that were passed over. */
  private roomLength = 0;
  private seed = 0;

  readonly mySide = computed<Color | null>(() => {
    const room = this.room();
    return room ? this.rooms.sideIn(room) : null;
  });

  /** Black sits at the bottom only for the player who is Black online. */
  readonly flipped = computed(() => this.mode() === 'online' && this.mySide() === 'b');

  readonly activeRules = computed(() => {
    const rules = this.state()?.rules ?? this.rules();
    return RULE_INFO.filter((r) => rules[r.key]);
  });

  readonly legal = computed(() => {
    const state = this.state();
    return state ? legalMoves(state) : [];
  });

  /** Online: someone resigned, or the game ended on the board. */
  readonly winner = computed<Color | 'draw' | null>(() => {
    const room = this.room();
    if (this.mode() === 'online' && room?.resigned) return other(room.resigned);
    return this.state()?.winner ?? null;
  });

  /** May the person at this screen move right now? */
  readonly canAct = computed(() => {
    const state = this.state();
    if (!state || this.winner()) return false;
    switch (this.mode()) {
      case 'local':
        return true;
      case 'computer':
        return state.turn === 'w' && !this.thinking();
      case 'online':
        return this.room()?.status === 'playing' && state.turn === this.mySide() && !this.sending();
    }
  });

  readonly sideName = (c: Color) => (c === 'w' ? 'White' : 'Black');

  readonly status = computed(() => {
    const state = this.state();
    if (!state) return '';
    const room = this.room();
    const winner = this.winner();
    if (winner) {
      if (winner === 'draw') return 'Draw.';
      const how = this.mode() === 'online' && room?.resigned ? 'by resignation' : 'by capturing the king';
      return `${this.sideName(winner)} wins ${how}.`;
    }
    if (this.mode() === 'online' && room?.status === 'waiting') return 'Waiting for an opponent to join…';
    const who = this.sideName(state.turn);
    const yours =
      this.mode() === 'online'
        ? state.turn === this.mySide()
        : this.mode() === 'computer'
          ? state.turn === 'w'
          : null;
    const lead =
      yours === null
        ? `${who} to move`
        : yours
          ? 'Your move'
          : this.mode() === 'online'
            ? `Waiting for ${who}`
            : `${who} is thinking`;
    const extra = state.movesLeft > 1 ? ' — frenzy: two moves!' : state.cur.length > 0 ? ' — one more move' : '';
    return lead + extra + '.';
  });

  readonly warning = computed(() => {
    const state = this.state();
    if (!state || this.winner()) return '';
    if (kingAttacked(state, state.turn)) return `${this.sideName(state.turn)}'s king can be captured!`;
    return '';
  });

  /** A reminder that the walls are about to move (they jump after Black's turn). */
  readonly wallNote = computed(() => {
    const state = this.state();
    if (!state || !state.rules.blocked || this.winner()) return '';
    return state.turn === 'b' ? 'The walls move after this turn.' : '';
  });

  readonly lastMove = computed<Move | null>(() => {
    const list = this.moves();
    return list.length ? parseMove(list[list.length - 1]) : null;
  });

  /** Moves from the selected piece (or the selected hand piece), by destination. */
  private readonly options = computed(() => {
    const byTarget = new Map<number, Move[]>();
    const from = this.selected();
    const drop = this.dropKind();
    for (const m of this.legal()) {
      const match =
        drop !== null
          ? m.drop === drop
          : from !== null && m.from === from.sq && (m.i ?? 0) === from.i;
      if (!match) continue;
      const list = byTarget.get(m.to) ?? [];
      list.push(m);
      byTarget.set(m.to, list);
    }
    return byTarget;
  });

  readonly cells = computed<CellView[]>(() => {
    const state = this.state();
    if (!state) return [];
    const options = this.options();
    const last = this.lastMove();
    const selected = this.selected();
    const over = !!this.winner();
    // Pieces the no-repeat rule is resting: moved last turn, and (the rule not being waived)
    // without a legal move now.
    const movable = new Set(
      this.legal()
        .filter((m) => !m.drop)
        .map((m) => movingPiece(state, m)!.id),
    );
    const resting =
      state.rules.noRepeat && !over ? state.prev[state.turn].filter((id) => !movable.has(id)) : [];
    const danger: number[] = [];
    if (!over) {
      for (const c of ['w', 'b'] as Color[]) {
        if (kingAttacked(state, c)) danger.push(kingSquare(state, c));
      }
    }
    const flipped = this.flipped();
    const cells: CellView[] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const rank = flipped ? row : 7 - row;
        const file = flipped ? 7 - col : col;
        const s = sq(file, rank);
        const cell = state.board[s];
        const moves = options.get(s);
        let target: CellView['target'] = '';
        if (moves) {
          target = captureSquare(state, moves[0]) >= 0 ? 'capture' : cell.length ? 'friend' : 'move';
        }
        cells.push({
          sq: s,
          dark: (file + rank) % 2 === 0,
          blocked: state.blocked[s],
          pieces: cell.map((p, i) => ({
            id: p.id,
            color: p.c,
            kinds: kindsOf(p.k),
            selected: selected?.sq === s && selected.i === i,
            resting: resting.includes(p.id),
            lastLife: state.rules.lives && !!p.spent && !(p.k & K),
          })),
          label: cell.length
            ? `${this.sideName(cell[0].c)} ${cell.map((p) => describeKinds(p.k)).join(' and ')}`
            : '',
          target,
          last: !!last && (last.to === s || last.from === s),
          danger: danger.includes(s),
          file: row === 7 ? 'abcdefgh'[file] : '',
          rank: col === 0 ? String(rank + 1) : '',
        });
      }
    }
    return cells;
  });

  /** The two hands, top one first as drawn. */
  readonly hands = computed(() => {
    const state = this.state();
    if (!state || !state.rules.drops) return null;
    const bottom: Color = this.flipped() ? 'b' : 'w';
    const hand = (c: Color) => ({
      color: c,
      pieces: HAND_KINDS.map((kind, i) => ({ kind, count: state.hands[c][i] })).filter((p) => p.count > 0),
      mine: this.canAct() && state.turn === c,
    });
    return { top: hand(other(bottom)), bottom: hand(bottom) };
  });

  /** What the choice dialog is asking: merge or share first, then (if needed) the promotion. */
  readonly choiceKind = computed<'' | 'friend' | 'promo'>(() => {
    const moves = this.choice();
    if (!moves) return '';
    return moves.some((m) => m.share) && moves.some((m) => !m.share) ? 'friend' : 'promo';
  });

  readonly promoKinds = computed(() => {
    const moves = this.choice() ?? [];
    return [16, 8, 4, 2].filter((kind) => moves.some((m) => m.promo === kind));
  });

  readonly shareLink = computed(() =>
    this.code() ? `${location.origin}/arcade/crazy-chess?room=${this.code()}` : '',
  );

  // ── The 3D board ─────────────────────────────────────────────────────────────────────────────

  constructor() {
    // The canvas comes and goes with the screen and the view toggle.
    effect(() => {
      const canvas = this.stage()?.nativeElement ?? null;
      untracked(() => void this.attachView(canvas));
    });
    // Whenever the position changes, show it: act out new moves, or just redraw.
    effect(() => {
      const state = this.state();
      const moves = this.moves();
      const flipped = this.flipped();
      untracked(() => this.present(state, moves, flipped));
    });
    // On a phone the game scrolls inside the screen: start each screen from its top.
    effect(() => {
      this.screen();
      (this.host.nativeElement.querySelector('.cc') as HTMLElement | null)?.scrollTo?.(0, 0);
    });
    // The tune plays while a game is on screen.
    effect(() => {
      const playing = this.screen() === 'game' && this.music();
      untracked(() => {
        if (playing) this.audio.startMusic();
        else this.audio.stopMusic();
      });
    });
    // The end of the game, and a king coming under attack, are heard on either board.
    effect(() => {
      const winner = this.winner();
      const busy = this.animating();
      untracked(() => {
        if (busy || winner === this.heardWinner) return;
        this.heardWinner = winner;
        if (!winner) return;
        if (winner === 'draw') this.audio.play('draw');
        else {
          const mine = this.mode() === 'online' ? this.mySide() : this.mode() === 'computer' ? 'w' : winner;
          this.audio.play(winner === mine ? 'win' : 'lose');
        }
      });
    });
    effect(() => {
      const warning = this.warning();
      const busy = this.animating();
      untracked(() => {
        if (busy || warning === this.heardWarning) return;
        this.heardWarning = warning;
        if (warning) this.audio.play('warn');
      });
    });
    effect(() => {
      const cells = this.cells();
      const selected = this.selected();
      const busy = this.animating();
      untracked(() => {
        if (!this.view3d) return;
        if (busy) {
          this.view3d.setHighlights(null);
          return;
        }
        const pick = (test: (c: CellView) => boolean) => cells.filter(test).map((c) => c.sq);
        this.view3d.setHighlights({
          selected: selected?.sq ?? -1,
          moves: pick((c) => c.target === 'move'),
          captures: pick((c) => c.target === 'capture'),
          friends: pick((c) => c.target === 'friend'),
          last: pick((c) => c.last),
          danger: pick((c) => c.danger),
        });
      });
    });
  }

  private async attachView(canvas: HTMLCanvasElement | null): Promise<void> {
    this.resizer?.disconnect();
    this.resizer = null;
    this.view3d?.dispose();
    this.view3d = null;
    this.shown = null;
    this.animating.set(false);
    if (!canvas) return;
    // three.js is only fetched when the 3D board is actually shown.
    const { ChessView3D } = await import('./view3d/view3d');
    if (this.stage()?.nativeElement !== canvas) return; // gone again while loading
    let view: ChessView3D;
    try {
      view = new ChessView3D(canvas);
    } catch {
      this.view.set('2d'); // no WebGL here: fall back to the flat board
      return;
    }
    this.view3d = view;
    view.onSquare = (square) => this.clickSquare(square);
    view.sfx = (name) => this.audio.play(name);
    const fit = () => {
      const width = canvas.clientWidth;
      if (width > 0) view.setSize(width, Math.round(width * 0.9));
    };
    this.resizer = new ResizeObserver(fit);
    this.resizer.observe(canvas);
    fit();
    this.present(this.state(), this.moves(), this.flipped());
  }

  /** Bring the 3D board up to date with the game. */
  private present(state: State | null, moves: string[], flipped: boolean): void {
    const view = this.view3d;
    if (!view || !state) {
      if (state && this.view() === '2d') this.flatSound(state, moves);
      this.shown = null;
      return;
    }
    view.setFlipped(flipped);
    const shown = this.shown;
    const extra = shown ? moves.length - shown.moves.length : -1;
    const follows =
      !!shown && extra > 0 && extra <= 3 && shown.moves.every((text, i) => moves[i] === text);
    this.shown = { state, moves };
    if (!follows) {
      // A new game, a rejoin, or a jump we can't act out: just show where things stand.
      this.queue = this.queue.then(() => {
        if (this.view3d === view) view.sync(state);
      });
      return;
    }
    // One or more moves on from what is showing: play each in turn.
    let from = shown!.state;
    for (const text of moves.slice(shown!.moves.length)) {
      const before = from;
      const wanted = parseMove(text);
      const move = wanted && legalMoves(before).find((m) => sameMove(m, wanted));
      if (!move) {
        this.queue = this.queue.then(() => {
          if (this.view3d === view) view.sync(state);
        });
        return;
      }
      const after = play(before, move);
      from = after;
      this.queued++;
      this.animating.set(true);
      this.queue = this.queue.then(async () => {
        if (this.view3d === view) {
          view.speed = this.queued > 1 ? 1.7 : 1;
          await view.animate(before, move, after);
        }
        this.queued--;
        if (this.queued === 0) {
          if (this.view3d === view && this.shown) view.sync(this.shown.state);
          this.animating.set(false);
        }
      });
    }
  }

  private flat: { state: State; count: number } | null = null;

  /** Sounds for the flat board: one per move, picked from what the move did. */
  private flatSound(state: State, moves: string[]): void {
    const last = this.flat;
    this.flat = { state, count: moves.length };
    if (!last || moves.length !== last.count + 1) return;
    const move = parseMove(moves[moves.length - 1]);
    if (!move) return;
    const pieces = (s: State) => s.board.reduce((n, cell) => n + cell.length, 0);
    if (move.drop) this.audio.play('fall');
    else if (captureSquare(last.state, move) >= 0) this.audio.play('jab');
    else if (pieces(state) < pieces(last.state)) this.audio.play('merge');
    else this.audio.play('move');
    // Pawns that changed sides.
    const sides = new Map(last.state.board.flat().map((p) => [p.id, p.c]));
    if (state.board.flat().some((p) => sides.has(p.id) && sides.get(p.id) !== p.c)) {
      this.audio.play('wololo');
    }
  }

  toggleSound(): void {
    this.sound.update((on) => !on);
    this.audio.muted = !this.sound();
    this.saveSetup();
    if (this.sound()) this.audio.play('select');
  }

  toggleMusic(): void {
    this.music.update((on) => !on);
    this.saveSetup();
  }

  setView(view: '3d' | '2d'): void {
    this.view.set(view);
    this.saveSetup();
  }

  // ── Setup ────────────────────────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    try {
      const saved = JSON.parse(localStorage.getItem('crazychess_setup') ?? 'null') as {
        rules?: Partial<Rules>;
        mode?: Mode;
        level?: Level;
        view?: string;
        sound?: boolean;
        music?: boolean;
      } | null;
      if (saved?.rules) {
        const rules = { ...NO_RULES };
        for (const key of RULE_KEYS) rules[key] = saved.rules[key] === true;
        this.rules.set(rules);
      }
      if (saved?.mode && ['computer', 'local', 'online'].includes(saved.mode)) this.mode.set(saved.mode);
      if (saved?.level && saved.level in LEVELS) this.level.set(saved.level);
      if (saved?.view === '2d' || saved?.view === '3d') this.view.set(saved.view);
      if (saved?.sound === false) {
        this.sound.set(false);
        this.audio.muted = true;
      }
      if (saved?.music === false) this.music.set(false);
    } catch {
      // A damaged save just means the defaults.
    }

    // A shared link (?room=CODE) or a game left open in this browser takes you straight back in.
    const linked = normalizeRoomKey(this.route.snapshot.queryParamMap.get('room') ?? '');
    const stored = localStorage.getItem('crazychess_room') ?? '';
    if (linked.length === 6) void this.joinRoom(linked);
    else if (stored) void this.resumeRoom(stored);
  }

  ngOnDestroy(): void {
    this.resizer?.disconnect();
    this.view3d?.dispose();
    this.view3d = null;
    this.audio.dispose();
    this.rooms.stop();
    if (this.aiTimer) clearTimeout(this.aiTimer);
  }

  private saveSetup(): void {
    localStorage.setItem(
      'crazychess_setup',
      JSON.stringify({
        rules: this.rules(),
        mode: this.mode(),
        level: this.level(),
        view: this.view(),
        sound: this.sound(),
        music: this.music(),
      }),
    );
  }

  setMode(mode: Mode): void {
    this.mode.set(mode);
    this.error.set('');
    this.saveSetup();
  }

  setLevel(level: Level): void {
    this.level.set(level);
    this.saveSetup();
  }

  toggleRule(key: keyof Rules): void {
    this.rules.update((r) => ({ ...r, [key]: !r[key] }));
    this.saveSetup();
  }

  /** Roll two to four rules at random. */
  randomRules(): void {
    const keys = [...RULE_KEYS];
    for (let i = keys.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [keys[i], keys[j]] = [keys[j], keys[i]];
    }
    const count = 2 + Math.floor(Math.random() * 3);
    const rules = { ...NO_RULES };
    for (const key of keys.slice(0, count)) rules[key] = true;
    this.rules.set(rules);
    this.saveSetup();
  }

  setAllRules(on: boolean): void {
    const rules = { ...NO_RULES };
    for (const key of RULE_KEYS) rules[key] = on;
    this.rules.set(rules);
    this.saveSetup();
  }

  start(): void {
    this.leaveRoom();
    this.seed = Math.floor(Math.random() * 0xffffffff);
    this.state.set(initialState(this.rules(), this.seed));
    this.moves.set([]);
    this.clearSelection();
    this.thinking.set(false);
    this.screen.set('game');
  }

  backToSetup(): void {
    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.leaveRoom();
    this.thinking.set(false);
    this.state.set(null);
    this.screen.set('setup');
  }

  // ── Playing ──────────────────────────────────────────────────────────────────────────────────

  private clearSelection(): void {
    this.selected.set(null);
    this.dropKind.set(null);
    this.choice.set(null);
  }

  clickSquare(s: number): void {
    const state = this.state();
    if (!state || !this.canAct() || this.animating()) return;
    const moves = this.options().get(s);
    if (moves) {
      if (moves.length > 1) this.choice.set(moves);
      else this.playMove(moves[0]);
      return;
    }
    const cell = state.board[s];
    if (cell.length > 0 && cell[0].c === state.turn) {
      // First click takes the top piece of a shared square; clicking again takes the other.
      const current = this.selected();
      this.dropKind.set(null);
      this.audio.play('select');
      if (current?.sq !== s) this.selected.set({ sq: s, i: cell.length - 1 });
      else if (cell.length > 1) this.selected.set({ sq: s, i: current.i === 0 ? 1 : 0 });
      else this.selected.set(null);
    } else {
      this.clearSelection();
    }
  }

  clickHand(color: Color, kind: number): void {
    const state = this.state();
    if (!state || !this.canAct() || state.turn !== color) return;
    this.selected.set(null);
    this.audio.play('select');
    this.dropKind.set(this.dropKind() === kind ? null : kind);
  }

  /** Answer the merge-or-share question; a promotion question may follow. */
  chooseFriend(share: boolean): void {
    const moves = (this.choice() ?? []).filter((m) => !!m.share === share);
    if (moves.length === 1) this.playMove(moves[0]);
    else if (moves.length > 1) this.choice.set(moves);
  }

  choosePromo(kind: number): void {
    const move = (this.choice() ?? []).find((m) => m.promo === kind);
    if (move) this.playMove(move);
  }

  cancelChoice(): void {
    this.choice.set(null);
  }

  private playMove(move: Move): void {
    const state = this.state();
    if (!state) return;
    const next = play(state, move);
    const text = moveToString(move);
    const count = this.roomLength;
    this.state.set(next);
    this.moves.update((list) => [...list, text]);
    this.clearSelection();

    if (this.mode() === 'online') {
      // Shown at once, but the room document decides: the next snapshot replaces all of this.
      this.sending.set(true);
      this.rooms
        .sendMove(this.code(), count, text, !!next.winner)
        .then((ok) => {
          if (!ok) this.applyRoom(this.room());
        })
        .catch((e) => {
          this.error.set(this.describeError(e));
          this.applyRoom(this.room());
        })
        .finally(() => this.sending.set(false));
    } else if (this.mode() === 'computer') {
      this.maybeComputerMove();
    }
  }

  private maybeComputerMove(): void {
    const state = this.state();
    if (!state || state.winner || state.turn !== 'b' || this.mode() !== 'computer') return;
    this.thinking.set(true);
    // A short pause so the player's own move is drawn before the search ties up the page.
    this.aiTimer = setTimeout(() => {
      const current = this.state();
      if (!current || current.winner || current.turn !== 'b') {
        this.thinking.set(false);
        return;
      }
      const { ms, depth } = LEVELS[this.level()];
      const move = chooseMove(current, ms, depth);
      if (!move) {
        this.thinking.set(false);
        return;
      }
      this.state.set(play(current, move));
      this.moves.update((list) => [...list, moveToString(move)]);
      this.thinking.set(false);
      this.maybeComputerMove(); // a frenzy turn has a second move
    }, 350);
  }

  resign(): void {
    const side = this.mySide();
    if (this.mode() !== 'online' || !side || this.winner()) return;
    this.rooms.resign(this.code(), side).catch((e) => this.error.set(this.describeError(e)));
  }

  // ── Online ───────────────────────────────────────────────────────────────────────────────────

  private describeError(e: unknown): string {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') {
      return 'The room server refused the request. The Firestore rules for Crazy Chess rooms may not be deployed yet.';
    }
    if (code === 'unavailable') return "Can't reach the room server. Check your connection.";
    return 'Something went wrong. Please try again.';
  }

  async createRoom(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const seed = Math.floor(Math.random() * 0xffffffff);
      const code = await this.rooms.create(this.rules(), seed);
      this.enterRoom(code);
    } catch (e) {
      this.error.set(this.describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  async joinRoom(raw: string = this.joinCode()): Promise<void> {
    if (this.busy()) return;
    const code = normalizeRoomKey(raw);
    if (code.length !== 6) {
      this.error.set('Room codes are 6 characters.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.mode.set('online');
    try {
      const result = await this.rooms.join(code);
      if (result === 'ok') this.enterRoom(code);
      else this.error.set(result === 'full' ? 'That game already has two players.' : `No room with the code ${code}.`);
    } catch (e) {
      this.error.set(this.describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Come back to a game left open in this browser, if it is still going and we are in it. */
  private async resumeRoom(code: string): Promise<void> {
    try {
      const room = await this.rooms.exists(code);
      if (room && room.status !== 'over' && this.rooms.sideIn(room)) {
        this.mode.set('online');
        this.enterRoom(code);
        return;
      }
    } catch {
      // Offline or refused: stay on the setup screen.
    }
    localStorage.removeItem('crazychess_room');
  }

  private enterRoom(code: string): void {
    this.code.set(code);
    this.room.set(null);
    this.clearSelection();
    localStorage.setItem('crazychess_room', code);
    this.rooms.watch(
      code,
      (room) => {
        if (!room) {
          this.error.set('The room was closed.');
          this.backToSetup();
          return;
        }
        this.applyRoom(room);
        this.screen.set('game');
      },
      (e) => this.error.set(this.describeError(e)),
    );
  }

  /** Rebuild everything from the room document. */
  private applyRoom(room: ChessRoom | null): void {
    if (!room) return;
    this.room.set(room);
    // Entries that aren't legal moves are passed over, the same way on every client.
    const rebuilt = replayLenient({ ...NO_RULES, ...room.rules }, room.seed, room.moves ?? []);
    // Keep a selection only while it is still our move in the same position.
    if (rebuilt.played.length !== this.moves().length) this.clearSelection();
    this.state.set(rebuilt.state);
    this.moves.set(rebuilt.played);
    this.roomLength = (room.moves ?? []).length;
    if (room.status === 'over') localStorage.removeItem('crazychess_room');
  }

  private leaveRoom(): void {
    this.rooms.stop();
    this.code.set('');
    this.room.set(null);
    this.sending.set(false);
    this.roomLength = 0;
    localStorage.removeItem('crazychess_room');
  }

  async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.shareLink());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    } catch {
      // No clipboard access: the link is on screen to copy by hand.
    }
  }
}
