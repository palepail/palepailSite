import { CrawlIconComponent } from './crawl-icon.component';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, output, signal } from '@angular/core';
import { PotionKind } from '../game/board';
import { CHARACTERS, CHARACTER_ORDER, Character, POTIONS } from '../game/content';

const LONG_PRESS_MS = 450;

/**
 * Pick one of the alchemists. Each card is compact; hovering one (or focusing it with the
 * keyboard) shows its full details beside the grid. On touch screens, a long press opens the
 * details as their own screen, with a button to choose that character.
 */
@Component({
  selector: 'app-crawl-character-select',
  imports: [CrawlIconComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css', './character-select.component.css'],
  template: `
    <ng-template #info let-c>
      <div class="info">
        <span class="info-name"><span aria-hidden="true"><crawl-icon [art]="'characters/' + c.kind" [emoji]="c.icon" /></span> {{ c.name }}</span>
        <span class="info-title">
          <span [style.color]="color(c.kind)"><crawl-icon [art]="'potions/' + c.kind" [emoji]="icon(c.kind)" /> {{ c.title }}</span>
          · <span class="hp">❤ {{ c.hp }} HP</span>
        </span>
        <ul>
          @for (perk of c.perks; track perk) {
            <li>{{ perk }}</li>
          }
          <li>{{ potionName(c.kind) }} potions turn up a little more often.</li>
        </ul>
        <p class="ability"><strong>{{ c.ability.name }}:</strong> {{ c.ability.description }}</p>
      </div>
    </ng-template>

    @if (details(); as kind) {
      <!-- The details screen, opened by a long press. -->
      <div class="details">
        <ng-container *ngTemplateOutlet="info; context: { $implicit: character(kind) }" />
        <div class="details-actions">
          <button type="button" class="primary" (click)="picked.emit(kind)">Choose {{ character(kind).name }}</button>
          <button type="button" class="back" (click)="details.set(null)">Back</button>
        </div>
      </div>
    } @else {
      <h2>Choose your alchemist</h2>
      <p class="muted">Hover over a character, or press and hold, to see what they do. Click or tap to choose.</p>
      <div class="layout">
        <div class="grid" role="list">
          @for (c of characters; track c.kind) {
            <button
              type="button"
              role="listitem"
              class="card pick"
              [class.focused]="focused() === c.kind"
              [attr.aria-label]="c.name + ' the ' + c.title"
              (pointerenter)="hover(c.kind, $event)"
              (focus)="focused.set(c.kind)"
              (pointerdown)="pressStart(c.kind, $event)"
              (pointerup)="pressEnd()"
              (pointercancel)="pressEnd()"
              (pointerleave)="pressEnd()"
              (contextmenu)="$event.preventDefault(); openDetails(c.kind)"
              (click)="choose(c.kind)"
            >
              <span class="card-icon" aria-hidden="true"><crawl-icon [art]="'characters/' + c.kind" [emoji]="c.icon" /></span>
              <span class="card-name">{{ c.name }}</span>
              <span class="pick-title" [style.color]="color(c.kind)">{{ c.title }}</span>
            </button>
          }
        </div>
        <!-- Every character's details sit in the same spot, so the pane is always as tall as the
             longest and the layout doesn't jump when you hover a different character. -->
        <div class="preview" aria-live="polite">
          @for (c of characters; track c.kind) {
            <div class="preview-item" [class.shown]="c.kind === focused()" [attr.aria-hidden]="c.kind !== focused()">
              <ng-container *ngTemplateOutlet="info; context: { $implicit: c }" />
            </div>
          }
        </div>
      </div>
    }
  `,
})
export class CharacterSelectComponent implements OnDestroy {
  readonly picked = output<PotionKind>();
  readonly characters: Character[] = CHARACTER_ORDER.map((kind) => CHARACTERS[kind]);
  /** The character shown in the details pane beside the grid. */
  readonly focused = signal<PotionKind>(CHARACTER_ORDER[0]);
  /** The character whose details screen is open (after a long press). */
  readonly details = signal<PotionKind | null>(null);

  private pressTimer?: ReturnType<typeof setTimeout>;
  private longPressed = false;

  ngOnDestroy(): void {
    clearTimeout(this.pressTimer);
  }

  character(kind: PotionKind): Character {
    return CHARACTERS[kind];
  }

  icon(kind: PotionKind): string {
    return POTIONS[kind].icon;
  }

  color(kind: PotionKind): string {
    return POTIONS[kind].color;
  }

  potionName(kind: PotionKind): string {
    return POTIONS[kind].name;
  }

  hover(kind: PotionKind, event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.focused.set(kind);
  }

  /** Touch: holding a card opens its details instead of choosing it. */
  pressStart(kind: PotionKind, event: PointerEvent): void {
    this.longPressed = false;
    if (event.pointerType === 'mouse') return;
    clearTimeout(this.pressTimer);
    this.pressTimer = setTimeout(() => this.openDetails(kind), LONG_PRESS_MS);
  }

  pressEnd(): void {
    clearTimeout(this.pressTimer);
  }

  openDetails(kind: PotionKind): void {
    clearTimeout(this.pressTimer);
    this.longPressed = true;
    this.focused.set(kind);
    this.details.set(kind);
  }

  choose(kind: PotionKind): void {
    // The click that ends a long press only closes it; it doesn't pick.
    if (this.longPressed) {
      this.longPressed = false;
      return;
    }
    this.picked.emit(kind);
  }
}
