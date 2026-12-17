import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { NavigationTab, Subtab } from '../navigation';

/** The project category shown on its own Arcade tab instead of under Projects. */
const ARCADE_CATEGORY = 'interactable';

@Component({
  selector: 'app-projects',
  imports: [CommonModule],
  templateUrl: './projects.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './projects.css',
})
export class Projects implements OnInit {
  projectsData: NavigationTab | undefined;
  subtabs: Subtab[] = [];
  /** This page is the Arcade (playable projects) rather than Projects. */
  arcade = false;

  constructor(private route: ActivatedRoute) {}

  ngOnInit() {
    // Data is already resolved by the route resolver
    const navigationData = this.route.snapshot.data['navigationData'];
    this.arcade = this.route.snapshot.data['section'] === 'arcade';
    if (navigationData) {
      const tabId = this.arcade ? 'arcade' : 'projects';
      this.projectsData = navigationData.navigation.find((tab: NavigationTab) => tab.id === tabId);
      const all: Subtab[] = navigationData.projects || [];
      this.subtabs = all.filter((subtab) => (subtab.id === ARCADE_CATEGORY) === this.arcade);
    }
  }

  getStatusClass(status: string): string {
    switch (status) {
      case 'Completed':
        return 'status-completed';
      case 'In Development':
        return 'status-in-development';
      case 'Defunct':
        return 'status-defunct';
      default:
        return 'status-default';
    }
  }

  isExternalLink(link: string): boolean {
    return link.startsWith('http');
  }
}
