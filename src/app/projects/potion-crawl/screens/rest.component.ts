import { CrawlIconComponent } from './crawl-icon.component';
import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { RestChoice } from '../game/run';

/** A rest stop: heal, or get tougher. */
@Component({
  selector: 'app-crawl-rest',
  imports: [CrawlIconComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css'],
  styles: `
    .scene-icon {
      font-size: 3rem;
      line-height: 1.2;
    }
    .choices {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem;
    }
  `,
  template: `
    <div class="scene-icon" aria-hidden="true"><crawl-icon art="scenes/rest" emoji="🏕️" /></div>
    <h2>Rest Stop</h2>
    <p>A quiet corner with a warm brazier. You have time for one thing.</p>
    <div class="choices">
      <button type="button" class="card" (click)="chosen.emit('sleep')">
        <span class="card-icon" aria-hidden="true"><crawl-icon art="rest/sleep" emoji="😴" /></span>
        <span class="card-name">Sleep</span>
        <span class="card-text">Heal 35% of your max HP.</span>
      </button>
      <button type="button" class="card" (click)="chosen.emit('train')">
        <span class="card-icon" aria-hidden="true"><crawl-icon art="rest/train" emoji="🏋️" /></span>
        <span class="card-name">Train</span>
        <span class="card-text">+6 max HP.</span>
      </button>
    </div>
  `,
})
export class RestComponent {
  readonly chosen = output<RestChoice>();
}
