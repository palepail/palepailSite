import { Routes } from '@angular/router';
import { Home } from './home/home';
import { Projects } from './projects/projects';
import { Hobbies } from './hobbies/hobbies';
import { Contact } from './contact/contact';
import { navigationResolver } from './navigation-resolver';

/** Interactable pages: on phones they take over the whole screen (see `App.gameMode`). */
const GAME = { game: true };

export const routes: Routes = [
  { path: '', redirectTo: '/home', pathMatch: 'full' },
  {
    path: 'home',
    component: Home,
    resolve: { navigationData: navigationResolver },
  },
  {
    path: 'projects',
    component: Projects,
    resolve: { navigationData: navigationResolver },
  },
  {
    // The Arcade: the playable projects (the "interactable" category), on their own tab.
    path: 'arcade',
    component: Projects,
    data: { section: 'arcade' },
    resolve: { navigationData: navigationResolver },
  },
  {
    path: 'arcade/number-crunch',
    data: GAME,
    loadComponent: () =>
      import('./projects/number-crunch/number-crunch').then((m) => m.NumberCrunch),
  },
  // Games used to live under Projects (and Ornament Drop was called Potion Drop): keep old links working.
  { path: 'projects/interactable/potion-drop', redirectTo: 'arcade/ornament-drop' },
  { path: 'projects/interactable/:game', redirectTo: 'arcade/:game' },
  {
    path: 'arcade/ornament-drop',
    data: GAME,
    loadComponent: () =>
      import('./projects/ornament-drop/ornament-drop.component').then((m) => m.OrnamentDropComponent),
  },
  {
    path: 'arcade/monkeys',
    data: GAME,
    loadComponent: () =>
      import('./projects/monkeys/monkeys.component').then((m) => m.MonkeysComponent),
  },
  {
    path: 'arcade/potion-crawl',
    data: GAME,
    loadComponent: () =>
      import('./projects/potion-crawl/potion-crawl.component').then((m) => m.PotionCrawlComponent),
  },
  {
    path: 'arcade/bear-brigade',
    data: GAME,
    loadComponent: () =>
      import('./projects/bear-brigade/bear-brigade.component').then((m) => m.BearBrigadeComponent),
  },
  {
    path: 'arcade/emberwick',
    data: GAME,
    loadComponent: () =>
      import('./projects/emberwick/emberwick.component').then((m) => m.EmberwickComponent),
  },
  {
    path: 'arcade/crazy-chess',
    data: GAME,
    loadComponent: () =>
      import('./projects/crazy-chess/crazy-chess.component').then((m) => m.CrazyChessComponent),
  },
  {
    path: 'arcade/fiddlesticks',
    data: GAME,
    loadComponent: () =>
      import('./projects/fiddlesticks/fiddlesticks.component').then((m) => m.FiddlesticksComponent),
  },
  {
    path: 'arcade/minecraft-map',
    data: GAME,
    loadComponent: () =>
      import('./projects/minecraft-map/minecraft-map.component').then(
        (m) => m.MinecraftMapComponent,
      ),
  },
  {
    path: 'hobbies',
    component: Hobbies,
    resolve: { navigationData: navigationResolver },
  },
  {
    path: 'contact',
    component: Contact,
    resolve: { navigationData: navigationResolver },
  },
];
