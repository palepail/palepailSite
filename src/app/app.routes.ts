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
    path: 'projects/interactable/number-crunch',
    data: GAME,
    loadComponent: () =>
      import('./projects/number-crunch/number-crunch').then((m) => m.NumberCrunch),
  },
  // Ornament Drop used to be called Potion Drop; keep old links working.
  { path: 'projects/interactable/potion-drop', redirectTo: 'projects/interactable/ornament-drop' },
  {
    path: 'projects/interactable/ornament-drop',
    data: GAME,
    loadComponent: () =>
      import('./projects/ornament-drop/ornament-drop.component').then((m) => m.OrnamentDropComponent),
  },
  {
    path: 'projects/interactable/monkeys',
    data: GAME,
    loadComponent: () =>
      import('./projects/monkeys/monkeys.component').then((m) => m.MonkeysComponent),
  },
  {
    path: 'projects/interactable/potion-crawl',
    data: GAME,
    loadComponent: () =>
      import('./projects/potion-crawl/potion-crawl.component').then((m) => m.PotionCrawlComponent),
  },
  {
    path: 'projects/interactable/minecraft-map',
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
