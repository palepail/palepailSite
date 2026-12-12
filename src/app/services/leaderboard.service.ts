import { Injectable } from '@angular/core';
import { collection, addDoc, query, orderBy, limit, getDocs, where } from 'firebase/firestore';
import { db } from '../firebase.config';

export interface LeaderboardEntry {
  name: string;
  score: number;
  difficulty: string;
  level: number;
  date: Date;
}

@Injectable({ providedIn: 'root' })
export class LeaderboardService {
  async addEntry(entry: LeaderboardEntry): Promise<void> {
    try {
      await addDoc(collection(db, 'NumberCrunchLeaderboard'), entry);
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
}