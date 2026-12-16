import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { GameEvent } from '../game/content';
import { EventOutcome } from '../game/run';

/** A random encounter: a short scene and a choice. */
@Component({
  selector: 'app-crawl-event',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css', './event.component.css'],
  template: `
    <div class="scene-icon" aria-hidden="true">{{ event().icon }}</div>
    <h2>{{ event().title }}</h2>
    <p>{{ event().text }}</p>
    @if (outcome(); as result) {
      <p class="outcome" aria-live="polite">{{ result.text }}</p>
      <button type="button" class="primary" (click)="done.emit()">
        {{ result.fight ? 'Fight!' : 'Continue' }}
      </button>
    } @else {
      <div class="choices">
        @for (choice of event().choices; track $index) {
          <button type="button" class="card choice" (click)="choose.emit($index)">
            <span class="card-name">{{ choice.label }}</span>
            <span class="card-text">{{ choice.detail }}</span>
          </button>
        }
      </div>
    }
  `,
})
export class EventComponent {
  readonly event = input.required<GameEvent>();
  readonly outcome = input<EventOutcome | null>(null);
  readonly choose = output<number>();
  readonly done = output<void>();
}
