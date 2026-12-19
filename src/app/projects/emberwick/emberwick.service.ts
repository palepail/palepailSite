import { Injectable } from '@angular/core';
import { addDoc, collection, getDocs, limit, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { db } from '../../firebase.config';
import { GhostSnapshot, HeroId, RunState } from './core/types';
import { ghostRoundKey, migrateGrid, sanitizeGhost } from './core/run';

/** Lifetime progress, kept in this browser only. */
export interface Profile {
  name: string;
  runs: number;
  bestRound: number;
  bossKills: number;
  pvpWins: number;
  bestArenaWins: number;
  lastHero: HeroId | null;
  quality: 'low' | 'high';
  speed: number;
  muted: boolean;
  seenHelp: boolean;
}

const PROFILE_KEY = 'emberwick.profile.v1';
const RUN_KEY = 'emberwick.run.v1';
const MINE_KEY = 'emberwick.myGhosts.v1';
const COLLECTION = 'EmberwickGhosts';

const DEFAULT_PROFILE: Profile = {
  name: '',
  runs: 0,
  bestRound: 0,
  bossKills: 0,
  pvpWins: 0,
  bestArenaWins: 0,
  lastHero: null,
  quality: 'high',
  speed: 1,
  muted: false,
  seenHelp: false,
};

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the game still works, it just forgets.
  }
}

@Injectable({ providedIn: 'root' })
export class EmberwickService {
  loadProfile(): Profile {
    return { ...DEFAULT_PROFILE, ...(readJson<Partial<Profile>>(PROFILE_KEY) ?? {}) };
  }

  saveProfile(profile: Profile): void {
    writeJson(PROFILE_KEY, profile);
  }

  loadRun(): RunState | null {
    const run = readJson<RunState>(RUN_KEY);
    if (!run || run.v !== 1 || run.over || !Array.isArray(run.cells) || !Array.isArray(run.items)) return null;
    return migrateGrid(run) ? run : null;
  }

  saveRun(run: RunState | null): void {
    if (!run || run.over) {
      try {
        localStorage.removeItem(RUN_KEY);
      } catch {
        // ignore
      }
      return;
    }
    writeJson(RUN_KEY, run);
  }

  /** Publish the player's build so others can fight it later. Failures are silent by design. */
  async publishGhost(ghost: GhostSnapshot): Promise<void> {
    const roundKey = ghostRoundKey(ghost.round);
    if (!ghost.items.length || roundKey === null) return;
    try {
      const ref = await addDoc(collection(db, COLLECTION), {
        v: 1,
        name: ghost.name,
        heroId: ghost.heroId,
        // Version and round together: see ghostRoundKey.
        round: roundKey,
        wins: ghost.wins,
        items: ghost.items.map((i) => ({ id: i.id, x: i.x, y: i.y, rot: i.rot, ...((i.lvl ?? 1) > 1 ? { lvl: i.lvl } : {}) })),
        boons: ghost.boons,
        rand: Math.random(),
        date: Timestamp.now(),
      });
      const mine = readJson<string[]>(MINE_KEY) ?? [];
      mine.push(ref.id);
      writeJson(MINE_KEY, mine.slice(-200));
    } catch (error) {
      console.warn('Emberwick: could not publish ghost', error);
    }
  }

  /**
   * Other players' builds for a round, in random order, and only ones made under the current
   * rules (see GHOST_VERSION). Empty when offline, blocked, or nobody has reached that round yet
   * — the game then falls back to generated opponents.
   */
  async fetchGhosts(round: number, count = 6): Promise<GhostSnapshot[]> {
    const roundKey = ghostRoundKey(round);
    if (roundKey === null) return [];
    try {
      const mine = new Set(readJson<string[]>(MINE_KEY) ?? []);
      const pivot = Math.random();
      const col = collection(db, COLLECTION);
      const run = async (op: '>=' | '<', dir: 'asc' | 'desc') =>
        (await getDocs(query(col, where('round', '==', roundKey), where('rand', op, pivot), orderBy('rand', dir), limit(count)))).docs;
      let docs = await run('>=', 'asc');
      if (docs.length < count) docs = [...docs, ...(await run('<', 'desc'))];
      const out: GhostSnapshot[] = [];
      for (const d of docs) {
        if (mine.has(d.id)) continue;
        // Anyone can write to this collection, so every document is rebuilt from content ids.
        const ghost = sanitizeGhost({ ...d.data(), round });
        if (ghost && ghost.items.length) out.push(ghost);
      }
      return out;
    } catch (error) {
      console.warn('Emberwick: ghosts unavailable, using generated opponents', error);
      return [];
    }
  }
}
