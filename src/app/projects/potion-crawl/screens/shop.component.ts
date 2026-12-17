import { CrawlIconComponent } from './crawl-icon.component';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ShopItem, describeReward } from '../game/run';

/** A travelling merchant's wares. */
@Component({
  selector: 'app-crawl-shop',
  imports: [CrawlIconComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css', './shop.component.css'],
  template: `
    <h2>🧑‍🌾 Wandering Merchant</h2>
    <p class="muted">"Finest goods this side of the cauldron!" You have 🪙 {{ gold() }}.</p>
    <div class="wares">
      @for (item of items(); track item.id) {
        <button
          type="button"
          class="card"
          [class.sold]="item.sold"
          [disabled]="item.sold || item.price > gold()"
          (click)="buy.emit(item)"
        >
          <span class="card-icon" aria-hidden="true"><crawl-icon [art]="info(item).art" [emoji]="info(item).icon" /></span>
          <span class="card-name">{{ info(item).name }}</span>
          <span class="card-text">{{ info(item).text }}</span>
          <span class="price">{{ item.sold ? 'Sold' : '🪙 ' + item.price }}</span>
        </button>
      }
    </div>
    <button type="button" class="primary" (click)="leave.emit()">Leave the shop</button>
  `,
})
export class ShopComponent {
  readonly items = input.required<ShopItem[]>();
  readonly gold = input(0);
  readonly buy = output<ShopItem>();
  readonly leave = output<void>();

  info(item: ShopItem) {
    return describeReward(item.reward);
  }
}
