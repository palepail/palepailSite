import { Component, signal, ChangeDetectionStrategy, inject, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, ResolveEnd, Router, RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.css',
})
export class App {
  protected readonly title = signal('palepail.com');
  sidebarOpen = false;
  /**
   * True on interactable pages (routes with `data.game`). On phones, styles.css then hides the
   * site chrome and locks the page to the game, with a small exit button back to Projects.
   */
  protected readonly gameMode = signal(false);

  constructor() {
    const router = inject(Router);
    // ResolveEnd fires before the page's component is created, so games can size themselves for
    // game mode as soon as they start.
    router.events
      .pipe(
        filter((event): event is ResolveEnd => event instanceof ResolveEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((event) => {
        let route: ActivatedRouteSnapshot | null = event.state.root;
        let game = false;
        while (route) {
          game ||= !!route.data['game'];
          route = route.firstChild;
        }
        this.gameMode.set(game);
        document.body.classList.toggle('game-mode', game);
        this.sidebarOpen = false;
      });
  }

  onNavClick(route: string) {
    // Close sidebar on mobile when navigation occurs
    if (window.innerWidth <= 768) {
      this.sidebarOpen = false;
    }
  }

  toggleSidebar() {
    this.sidebarOpen = !this.sidebarOpen;
  }
}
