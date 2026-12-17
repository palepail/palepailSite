import { CrawlIconComponent } from './crawl-icon.component';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Reward, describeReward } from '../game/run';

/** After a won fight: the gold found, and a choice of one more reward. */
@Component({
  selector: 'app-crawl-reward',
  imports: [CrawlIconComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css'],
  styles: `
    .rewards {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.5rem;
      margin-bottom: 0.6rem;
    }
    .skip {
      background: none;
      border: none;
      color: #b9acd6;
      font: inherit;
      text-decoration: underline;
      cursor: pointer;
    }
    @media (max-width: 480px) {
      .rewards {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
  template: `
    <h2>{{ title() }}</h2>
    <p>You find 🪙 {{ gold() }} gold. Choose one more thing to take with you.</p>
    <div class="rewards">
      @for (reward of rewards(); track $index) {
        <button type="button" class="card" (click)="chosen.emit(reward)">
          <span class="card-icon" aria-hidden="true"><crawl-icon [art]="info(reward).art" [emoji]="info(reward).icon" /></span>
          <span class="card-name">{{ info(reward).name }}</span>
          <span class="card-text">{{ info(reward).text }}</span>
        </button>
      }
    </div>
    <button type="button" class="skip" (click)="chosen.emit(null)">Skip</button>
  `,
})
export class RewardComponent {
  readonly title = input('Victory!');
  readonly gold = input(0);
  readonly rewards = input.required<Reward[]>();
  readonly chosen = output<Reward | null>();

  info(reward: Reward) {
    return describeReward(reward);
  }
}
