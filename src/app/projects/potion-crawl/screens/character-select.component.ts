import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { CHARACTERS, Character, ELEMENTS, Element, POTIONS } from '../game/content';

/** Pick one of the four alchemists, one per element. */
@Component({
  selector: 'app-crawl-character-select',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css', './character-select.component.css'],
  template: `
    <h2>Choose your alchemist</h2>
    <p class="muted">Each one masters an element, whose potions turn up a little more often. Enemies are weak to some elements and resist others.</p>
    <div class="characters">
      @for (character of characters; track character.element) {
        <button type="button" class="card character" (click)="picked.emit(character.element)">
          <span class="card-name"><span aria-hidden="true">{{ character.icon }}</span> {{ character.name }}</span>
          <span class="element">
            <span [style.color]="color(character.element)">{{ icon(character.element) }} {{ character.title }}</span>
            · <span class="hp">❤ {{ character.hp }} HP</span>
          </span>
          <ul>
            @for (perk of character.perks; track perk) {
              <li>{{ perk }}</li>
            }
          </ul>
          <span class="ability"><strong>{{ character.ability.name }}:</strong> {{ character.ability.description }}</span>
        </button>
      }
    </div>
  `,
})
export class CharacterSelectComponent {
  readonly picked = output<Element>();
  readonly characters: Character[] = ELEMENTS.map((element) => CHARACTERS[element]);

  icon(element: Element): string {
    return POTIONS[element].icon;
  }

  color(element: Element): string {
    return POTIONS[element].color;
  }
}
