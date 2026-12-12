import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { collection, addDoc, query, orderBy, limit, getDocs, where, updateDoc, doc } from 'firebase/firestore';
import { db } from '../firebase.config';
import { LeaderboardService, LeaderboardEntry } from './leaderboard.service';

export type { LeaderboardEntry };

export interface ActionEvent {
  timestamp: number;
  type: 'damage' | 'scramble' | 'healing';
  amount?: number;
  isAssist?: boolean;
}

export interface LevelRecording {
  sessionId: string;
  target: number;
  difficulty: 'easy' | 'normal' | 'hard';
  playerName?: string;
  startTime: number;
  endTime: number;
  actions: ActionEvent[];
  totalDamageDealt: number;
  enemyHealthAtStart: number;
  playerHealthAtStart: number;
  gridSeed: number; // Seed for deterministic grid generation
  scrambleSeeds: number[]; // Seeds for deterministic scrambling
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function isPlayableReplay(replay: LevelRecording): boolean {
  return (
    isNumber(replay.enemyHealthAtStart) && replay.enemyHealthAtStart > 0 &&
    isNumber(replay.playerHealthAtStart) && replay.playerHealthAtStart > 0 &&
    isNumber(replay.startTime) && isNumber(replay.endTime) && replay.endTime > replay.startTime &&
    isNumber(replay.gridSeed) &&
    Array.isArray(replay.scrambleSeeds) && replay.scrambleSeeds.every(isNumber) &&
    Array.isArray(replay.actions) &&
    replay.actions.every(
      (action) =>
        isNumber(action?.timestamp) &&
        ['damage', 'scramble', 'healing'].includes(action.type) &&
        (action.amount === undefined || isNumber(action.amount)),
    ) &&
    (replay.playerName === undefined || typeof replay.playerName === 'string')
  );
}

@Injectable({ providedIn: 'root' })
export class NumberCrunchService {
  private playerNames: string[] = [];

  constructor(private http: HttpClient) {
    this.loadPlayerNames();
  }

  private loadPlayerNames() {
    this.http.get<string[]>('/assets/player-names.json').subscribe({
      next: (names) => {
        this.playerNames = names;
      },
      error: (error) => {
        console.error('Error loading player names:', error);
        // Fallback to some default names
        this.playerNames = ['Anonymous Player', 'Mystery Gamer', 'Unknown Hero'];
      }
    });
  }
  async addEntry(entry: LeaderboardEntry): Promise<void> {
    try {
      // Only the fields firestore.rules allows: anything else is rejected.
      const { name, score, difficulty, level, date } = entry;
      await addDoc(collection(db, 'NumberCrunchLeaderboard'), { name, score, difficulty, level, date });
    } catch (error) {
      console.error('Error adding entry:', error);
      // Don't throw - let the game continue even if leaderboard fails
    }
  }

  async getTopEntries(count: number = 10): Promise<LeaderboardEntry[]> {
    try {
      const q = query(collection(db, 'NumberCrunchLeaderboard'), orderBy('score', 'desc'), orderBy('date', 'desc'), limit(count));
      const querySnapshot = await getDocs(q);
      return querySnapshot.docs.map(doc => doc.data() as LeaderboardEntry);
    } catch (error) {
      console.warn('Leaderboard unavailable (possibly blocked by ad blocker):', error);
      return [];
    }
  }

  // Check if Firestore is accessible
  async isAvailable(): Promise<boolean> {
    try {
      await this.getTopEntries(1);
      return true;
    } catch (error) {
      return false;
    }
  }

  // Replay functionality
  async saveReplay(recording: LevelRecording): Promise<void> {
    try {
      // Clean up actions array to remove undefined values
      const cleanActions = recording.actions.map(action => ({
        timestamp: action.timestamp,
        type: action.type,
        ...(action.amount !== undefined && { amount: action.amount }),
        ...(action.isAssist !== undefined && { isAssist: action.isAssist })
      }));

      // Create a clean object without undefined values
      const cleanRecording = {
        sessionId: recording.sessionId,
        target: recording.target,
        difficulty: recording.difficulty,
        startTime: recording.startTime,
        endTime: recording.endTime,
        actions: cleanActions,
        totalDamageDealt: recording.totalDamageDealt,
        enemyHealthAtStart: recording.enemyHealthAtStart,
        playerHealthAtStart: recording.playerHealthAtStart,
        gridSeed: recording.gridSeed,
        scrambleSeeds: recording.scrambleSeeds,
        ...(recording.playerName && { playerName: recording.playerName })
      };

      console.log('Saving replay:', cleanRecording);
      await addDoc(collection(db, 'NumberCrunchReplays'), cleanRecording);
      console.log('Replay saved successfully');
    } catch (error) {
      console.error('Error saving replay:', error);
      // Don't throw - let the game continue even if replay save fails
    }
  }

  async updateReplaysWithPlayerName(sessionId: string, playerName: string): Promise<void> {
    try {
      // Query for all replays with the matching sessionId
      const q = query(
        collection(db, 'NumberCrunchReplays'),
        where('sessionId', '==', sessionId)
      );
      const querySnapshot = await getDocs(q);

      // Update each replay with the player name
      const updatePromises = querySnapshot.docs.map(doc => 
        updateDoc(doc.ref, { playerName })
      );

      await Promise.all(updatePromises);
      console.log(`Updated ${updatePromises.length} replays with player name: ${playerName}`);
    } catch (error) {
      console.error('Error updating replays with player name:', error);
      // Don't throw - let the game continue even if replay update fails
    }
  }

  generateRandomPlayerName(): string {
    if (this.playerNames.length === 0) {
      return 'Loading...'; // Or a default name
    }
    const randomIndex = Math.floor(Math.random() * this.playerNames.length);
    return this.playerNames[randomIndex];
  }

  async getReplaysByTarget(target: number, count: number = 10): Promise<LevelRecording[]> {
    try {
      const q = query(
        collection(db, 'NumberCrunchReplays'),
        where('target', '==', target),
        orderBy('sessionId'), // Use sessionId for unique ordering
        limit(count)
      );
      const querySnapshot = await getDocs(q);
      // Anyone can write a replay, so drop any the game couldn't play back.
      const replays = querySnapshot.docs
        .map(doc => doc.data() as LevelRecording)
        .filter(isPlayableReplay);
      
      // Sort by endTime after fetching to get fastest times first
      return replays.sort((a, b) => a.endTime - b.endTime);
    } catch (error) {
      console.warn('Replays unavailable:', error);
      return [];
    }
  }
}