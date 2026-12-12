import { Component, DOCUMENT, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { I18n } from '../i18n';
import { StatusService } from '../core/status.service';
import { percentAt, type Grid } from '../cockpit/combat/combat-model';
import { gridLinesOf } from '../cockpit/combat/battle-board';
import { ProjectorService, type ProjectedCombat, type ProjectedCombatant, type ProjectedHealth } from './projector.service';

/** Lit segments of the health bar (out of HEALTH_SEGMENTS) for each enemy health state. */
const ENEMY_HEALTH_SEGMENTS: Record<ProjectedHealth, number> = {
  unhurt: 10,
  wounded: 7,
  bloodied: 4,
  down: 0,
};

/** Number of segments in a health bar. */
const HEALTH_SEGMENTS = 10;

/** A PC or ally at or below this share of its maximum hit points is low. */
const LOW_HP_SHARE = 0.3;

/** Width of one tile in CSS px for a window width: clamp(64px, 5vw, 110px). Mirrored in projector-page.css. */
export function tileWidth(vw: number): number {
  return Math.min(110, Math.max(64, 0.05 * vw));
}

/** Gap between tiles in px: max(8px, 0.6vw). Mirrored in projector-page.css. */
export function tileGap(vw: number): number {
  return Math.max(8, 0.006 * vw);
}

/**
 * How many tiles fit the row: the row may take at most 70% of the width, minus room for the round label
 * (one tile width). At least 1.
 */
export function tilesFit(vw: number): number {
  const w = tileWidth(vw);
  const g = tileGap(vw);
  const room = 0.7 * vw - w;
  return Math.max(1, Math.floor((room + g) / (w + g)));
}

/** A token on the map: the combatant's initials at the centre of its cell, in percent of the map. */
export interface ProjectedToken {
  id: string;
  name: string;
  label: string;
  side: ProjectedCombatant['side'];
  current: boolean;
  defeated: boolean;
  left: number;
  top: number;
}

/**
 * Resolves once the picture is decoded, or once it has failed to load. Never rejects, so the caller always
 * gets to swap: a broken picture must not leave the screen black.
 */
export async function preloadImage(src: string): Promise<void> {
  try {
    const img = new Image();
    img.src = src;
    try {
      await img.decode();
    } catch {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        });
      }
    }
  } catch {
    /* no Image support: swap anyway */
  }
}

/** The first letters of the first two words of a name: "Mira Vell" is MV, "Ogre" is O. */
export function tokenLabel(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
  return letters || '?';
}

/**
 * The projector window: no controls, black, shows the current projection or a neutral rest screen.
 * A projected fight shows the battle map (when there is one) with its tokens, and the initiative
 * order as a row of tiles at the bottom right. The creature on turn is the leftmost tile.
 */
@Component({
  selector: 'ms-projector-page',
  templateUrl: './projector-page.html',
  styleUrl: './projector-page.css',
  host: { '(dblclick)': 'toggleFullscreen()' },
})
export class ProjectorPage {
  private readonly projector = inject(ProjectorService);
  private readonly status = inject(StatusService);
  readonly i18n = inject(I18n);
  private readonly title = inject(Title);
  private readonly document = inject(DOCUMENT);

  readonly campaignName = computed(() => this.status.campaign()?.name ?? '');
  readonly imageSrc = computed(() => {
    const projection = this.projector.current();
    return projection.kind === 'image' ? projection.src : null;
  });
  /**
   * The two stacked picture layers. `front` is the visible one; the other is loaded first and then
   * cross-faded in, so the previous picture stays on screen until the next one is ready.
   */
  readonly layers = signal<[string | null, string | null]>([null, null]);
  readonly front = signal<0 | 1>(0);
  /** The combat map picture; it changes only after the new one is preloaded, so the map never goes blank. */
  readonly mapSrc = signal<string | null>(null);
  private imageRequest = 0;
  private mapRequest = 0;
  /** The fight on screen; null when no fight runs, which shows the rest screen. */
  readonly combat = computed<ProjectedCombat | null>(() => {
    const projection = this.projector.current();
    return projection.kind === 'combat' ? projection.combat : null;
  });
  /** Width over height of the map image, once it has loaded; used only when the map has no grid. */
  readonly mapRatio = signal<number | null>(null);
  /** The box of the map keeps the grid's proportions when there is one, else the image's own. */
  readonly ratio = computed(() => {
    const map = this.combat()?.map;
    if (map?.cols && map.rows) return map.cols / map.rows;
    return this.mapRatio() ?? 16 / 9;
  });
  /** The window size in CSS pixels, kept up to date on resize. */
  readonly vw = signal(typeof window !== 'undefined' ? window.innerWidth : 1920);
  readonly vh = signal(typeof window !== 'undefined' ? window.innerHeight : 1080);
  /**
   * The tiles of the initiative row. The row starts at the creature on turn and continues in order, wrapping.
   * When not all combatants fit, the last slot is left for the "+N" tile.
   */
  readonly visibleOrder = computed<ProjectedCombatant[]>(() => {
    const combat = this.combat();
    if (!combat) return [];
    const order = combat.order;
    const n = order.length;
    if (n === 0) return [];
    const found = order.findIndex((c) => c.current);
    const start = found < 0 ? 0 : found;
    const fit = tilesFit(this.vw());
    const count = n <= fit ? n : Math.max(1, fit - 1);
    return Array.from({ length: count }, (_, k) => order[(start + k) % n]);
  });
  /** How many combatants are left out of the row (0 when all of them are shown). */
  readonly hiddenCount = computed(() => {
    const n = this.combat()?.order.length ?? 0;
    return n - this.visibleOrder().length;
  });
  /**
   * True when the map frame, fitted to the screen, leaves a band at the bottom at least as tall as the tiles,
   * so the frame aligns to the top and the tiles sit in the band instead of over the map.
   */
  readonly alignTop = computed(() => {
    if (!this.combat()?.map) return false;
    const vw = this.vw();
    const vh = this.vh();
    const frameHeight = Math.min(vh, vw / this.ratio());
    const band = vh - frameHeight;
    const tileH = (tileWidth(vw) * 4) / 3 * 1.12 + 0.04 * vh;
    return band >= tileH;
  });
  /** The grid lines of the map as one path in a viewBox of cells; null when the map has no grid. */
  readonly gridLines = computed(() => {
    const m = this.combat()?.map;
    return m?.cols && m.rows ? gridLinesOf({ cols: m.cols, rows: m.rows }) : null;
  });
  readonly tokens = computed<ProjectedToken[]>(() => {
    const combat = this.combat();
    if (!combat?.map) return [];
    const grid: Grid | null = combat.map.cols && combat.map.rows ? { cols: combat.map.cols, rows: combat.map.rows } : null;
    return Object.entries(combat.positions).flatMap(([id, cell]) => {
      const who = combat.order.find((c) => c.id === id);
      if (!who) return [];
      const at = percentAt(cell, grid);
      return [
        {
          id,
          name: who.name,
          label: tokenLabel(who.name),
          side: who.side,
          current: who.current,
          defeated: !!who.defeated,
          left: at.left,
          top: at.top,
        },
      ];
    });
  });

  constructor() {
    this.projector.listen();
    effect(() => {
      const name = this.campaignName();
      const label = this.i18n.t('projector.title');
      this.i18n.language();
      this.title.setTitle(name ? `${name} · ${label}` : label);
    });
    effect(() => {
      const src = this.imageSrc();
      untracked(() => void this.showImage(src));
    });
    effect(() => {
      const src = this.combat()?.map?.src ?? null;
      untracked(() => void this.showMap(src));
    });
  }

  /** Shows a projected image: preloads it, then cross-fades it onto the hidden layer. Stale loads are dropped. */
  private async showImage(src: string | null): Promise<void> {
    const request = ++this.imageRequest;
    if (src === null) {
      this.layers.set([null, null]);
      this.front.set(0);
      return;
    }
    if (src === this.layers()[this.front()]) return;
    await preloadImage(src);
    if (request !== this.imageRequest) return;
    const back: 0 | 1 = this.front() === 0 ? 1 : 0;
    const next: [string | null, string | null] = [...this.layers()];
    next[back] = src;
    this.layers.set(next);
    this.front.set(back);
  }

  /** Shows the combat map: the new picture replaces the old one only once it has loaded. */
  private async showMap(src: string | null): Promise<void> {
    const request = ++this.mapRequest;
    if (src === null) {
      this.mapSrc.set(null);
      return;
    }
    if (src === this.mapSrc()) return;
    await preloadImage(src);
    if (request !== this.mapRequest) return;
    this.mapSrc.set(src);
  }

  /** Remembers the image's own proportions for a map without a grid. */
  onMapLoad(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) this.mapRatio.set(img.naturalWidth / img.naturalHeight);
  }

  /** The initials shown on a tile without artwork. */
  initials(name: string): string {
    return tokenLabel(name);
  }

  /** The CSS background-image of a tile with artwork, or null when the combatant has none. */
  artwork(c: ProjectedCombatant): string | null {
    if (!c.image) return null;
    return `url("${c.image.replace(/"/g, '%22').replace(/\\/g, '%5C')}")`;
  }

  /** The slots of the health bar, 0..HEALTH_SEGMENTS-1, in order. */
  readonly segmentSlots = Array.from({ length: HEALTH_SEGMENTS }, (_, i) => i);

  /**
   * The lit segments of the health bar, 0..10, or null when health is unknown (no bar). Enemies follow their
   * health word; PCs and allies follow hit points as a share of the maximum, rounded to the nearest segment.
   */
  healthSegments(c: ProjectedCombatant): number | null {
    if (c.side === 'enemy') return c.health ? ENEMY_HEALTH_SEGMENTS[c.health] : null;
    const ratio = this.hpRatio(c);
    if (ratio === null) return null;
    return Math.min(HEALTH_SEGMENTS, Math.max(0, Math.round(HEALTH_SEGMENTS * ratio)));
  }

  /** The health bar takes the danger hatch: a bloodied enemy, or a PC or ally at 30% of its maximum or below. */
  healthLow(c: ProjectedCombatant): boolean {
    if (c.side === 'enemy') return c.health === 'bloodied';
    const ratio = this.hpRatio(c);
    return ratio !== null && ratio <= LOW_HP_SHARE;
  }

  /** Hit points as a share of the maximum, or null when either is unknown. */
  private hpRatio(c: ProjectedCombatant): number | null {
    if (c.hp === undefined || c.hpMax === undefined || c.hpMax <= 0) return null;
    return c.hp / c.hpMax;
  }

  /** Keeps the window size signals in step with the window. */
  @HostListener('window:resize')
  onResize(): void {
    this.vw.set(window.innerWidth);
    this.vh.set(window.innerHeight);
  }

  /** Double-click toggles fullscreen. There is deliberately no visible button. */
  toggleFullscreen(): void {
    const doc = this.document;
    if (doc.fullscreenElement) {
      void doc.exitFullscreen().catch(() => {});
    } else {
      void doc.documentElement.requestFullscreen().catch(() => {});
    }
  }
}
