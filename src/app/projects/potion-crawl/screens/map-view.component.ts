import { CrawlIconComponent } from './crawl-icon.component';
import { artUrl } from '../game/art';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { AreaMap, MapNode, NodeType, reachable } from '../game/map';

const ICONS: Record<NodeType, string> = {
  fight: '⚔️',
  elite: '💀',
  event: '❓',
  shop: '💰',
  rest: '🏕️',
  boss: '👑',
};

const LABELS: Record<NodeType, string> = {
  fight: 'Fight',
  elite: 'Elite fight',
  event: 'Unknown room',
  shop: 'Shop',
  rest: 'Rest stop',
  boss: 'Boss',
};

const WIDTH = 500;
const HEIGHT = 500;

/** The area map: pick the next room along the paths, up toward the boss. */
@Component({
  selector: 'app-crawl-map',
  imports: [CrawlIconComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./screens.css', './map-view.component.css'],
  template: `
    <p class="muted">Choose your next room. The boss waits at the top.</p>
    <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" role="group" aria-label="Area map">
      @for (edge of edges(); track edge.key) {
        <line
          [attr.x1]="edge.x1"
          [attr.y1]="edge.y1"
          [attr.x2]="edge.x2"
          [attr.y2]="edge.y2"
          [class.walked]="edge.walked"
        />
      }
      @for (node of nodes(); track node.id) {
        <g
          class="node"
          [class.available]="node.available"
          [class.visited]="node.visited"
          [class.current]="node.current"
          [class.boss]="node.type === 'boss'"
          [attr.transform]="'translate(' + node.x + ' ' + node.y + ')'"
          [attr.role]="node.available ? 'button' : null"
          [attr.tabindex]="node.available ? 0 : null"
          [attr.aria-label]="node.label"
          (click)="node.available && go.emit(node.node)"
          (keydown.enter)="node.available && go.emit(node.node)"
          (keydown.space)="node.available && go.emit(node.node)"
        >
          <title>{{ node.label }}</title>
          <circle [attr.r]="node.type === 'boss' ? 32 : 25" />
          @if (node.art; as href) {
            <image
              [attr.href]="href"
              [attr.x]="node.type === 'boss' ? -26 : -20"
              [attr.y]="node.type === 'boss' ? -26 : -20"
              [attr.width]="node.type === 'boss' ? 52 : 40"
              [attr.height]="node.type === 'boss' ? 52 : 40"
            />
          } @else {
            <text [attr.font-size]="node.type === 'boss' ? 30 : 23">{{ node.icon }}</text>
          }
        </g>
      }
    </svg>
    <ul class="legend">
      @for (entry of legend; track entry.type) {
        <li><span aria-hidden="true"><crawl-icon [art]="'map/' + entry.type" [emoji]="entry.icon" /></span> {{ entry.label }}</li>
      }
    </ul>
  `,
})
export class MapViewComponent {
  readonly map = input.required<AreaMap>();
  readonly position = input<string | null>(null);
  readonly visited = input<string[]>([]);
  readonly go = output<MapNode>();

  readonly width = WIDTH;
  readonly height = HEIGHT;
  readonly legend = (Object.keys(ICONS) as NodeType[]).map((type) => ({ type, icon: ICONS[type], label: LABELS[type] }));

  private readonly points = computed(() => {
    const map = this.map();
    const points = new Map<string, { x: number; y: number }>();
    for (const node of map.nodes) {
      // A little wobble, the same every time for a given room, so the map looks hand-drawn.
      const seed = (node.row * 7 + node.lane * 13) % 9;
      const wobble = node.type === 'boss' ? 0 : (seed - 4) * 3;
      points.set(node.id, {
        x: 60 + (node.lane * (WIDTH - 120)) / (map.lanes - 1) + wobble,
        y: HEIGHT - 40 - (node.row * (HEIGHT - 90)) / (map.rows - 1) + (node.type === 'boss' ? 6 : wobble / 2),
      });
    }
    return points;
  });

  readonly nodes = computed(() => {
    const available = new Set(reachable(this.map(), this.position()).map((n) => n.id));
    const visited = new Set(this.visited());
    return this.map().nodes.map((node) => {
      const point = this.points().get(node.id)!;
      return {
        node,
        id: node.id,
        type: node.type,
        icon: ICONS[node.type],
        art: artUrl(`map/${node.type}`),
        x: point.x,
        y: point.y,
        available: available.has(node.id),
        visited: visited.has(node.id),
        current: node.id === this.position(),
        label: `${LABELS[node.type]}${available.has(node.id) ? ' (go here)' : visited.has(node.id) ? ' (visited)' : ''}`,
      };
    });
  });

  readonly edges = computed(() => {
    const visited = this.visited();
    const walked = new Set(visited.slice(1).map((id, i) => `${visited[i]}>${id}`));
    return this.map().nodes.flatMap((node) =>
      node.next.map((next) => {
        const from = this.points().get(node.id)!;
        const to = this.points().get(next)!;
        const key = `${node.id}>${next}`;
        return { key, x1: from.x, y1: from.y, x2: to.x, y2: to.y, walked: walked.has(key) };
      }),
    );
  });
}
