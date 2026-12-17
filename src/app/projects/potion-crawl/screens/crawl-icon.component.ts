import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { artUrl } from '../game/art';

/**
 * An icon that shows painted art when it exists, and the emoji otherwise. It's sized by the
 * surrounding font size, like the emoji it replaces.
 */
@Component({
  selector: 'crawl-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (url(); as src) {
      <img [src]="src" alt="" draggable="false" decoding="async" />
    } @else {
      {{ emoji() }}
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      place-items: center;
      line-height: 1;
      vertical-align: middle;
    }
    img {
      width: 1.25em;
      height: 1.25em;
      object-fit: contain;
      filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.45));
    }
  `,
})
export class CrawlIconComponent {
  /** Art key, e.g. 'enemies/bat'. */
  readonly art = input<string | null | undefined>();
  /** Shown when there's no painted art for the key. */
  readonly emoji = input<string>('');
  protected readonly url = computed(() => artUrl(this.art()));
}
