import { CrawlIconComponent } from './crawl-icon.component';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { POTION_KINDS } from '../game/board';
import { Character, POTIONS } from '../game/content';

/** The side panel: what each potion does, the rules, and the battle log. */
@Component({
  selector: 'app-crawl-guide',
  imports: [CrawlIconComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './guide.component.css',
  template: `
    <h2>Potions</h2>
    <ul class="legend">
      @for (potion of potions; track potion.kind) {
        <li>
          <span class="swatch" [style.background]="potion.color" aria-hidden="true"></span>
          <span>
            <strong><crawl-icon [art]="'potions/' + potion.kind" [emoji]="potion.icon" /> {{ potion.name }}</strong>
            <span class="shape">{{ potion.shape }}</span><br />
            {{ potion.effect }}
          </span>
        </li>
      }
    </ul>
    @if (character() && damage(); as each) {
      <p class="note">
        As {{ character()?.name }}: Fire {{ each.fire }}, Frost {{ each.frost }}, Arcane {{ each.arcane }} damage per potion.
      </p>
    }
    <h2>How it works</h2>
    <ul class="rules">
      <li>Each swap that makes a match is one turn. Cascades multiply their potions' effects.</li>
      <li>Enemies count down each turn and attack at 0. Click an enemy to target it.</li>
      <li>Enemies take 50% more from elements they're weak to, and half from ones they resist.</li>
      <li>Some enemies turn potions into <strong>sludge</strong>. Match next to it to clear it.</li>
      <li>Fill your gauge with Arcane potions to use your special ability.</li>
    </ul>
    @if (messages().length) {
      <h2>Log</h2>
      <ol class="log" aria-live="polite">
        @for (message of messages(); track $index) {
          <li>{{ message }}</li>
        }
      </ol>
    }
  `,
})
export class GuideComponent {
  readonly character = input<Character | null>(null);
  readonly damage = input<Record<'fire' | 'frost' | 'arcane', number> | null>(null);
  readonly messages = input<string[]>([]);
  readonly potions = POTION_KINDS.map((kind) => POTIONS[kind]);
}
