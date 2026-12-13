import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardModuleView } from "@shared/cockpit-types";
import { actionsVisible } from "./geometry";
import { CockpitCanvas } from "./canvas";

const enemy = {
  id: "enemy",
  kind: "enemy",
  ref: { type: "doc", path: "enemy.md" },
  pinned: false,
  reason: "",
  addedBy: "agent",
  addedAt: "2026-12-13T00:00:00Z",
  updatedAt: "2026-12-13T00:00:00Z",
  x: 0,
  y: 0,
  w: 240,
  h: 160,
  content: {
    title: "Enemy",
    subtitle: "Goblin",
    summary: "A small green raider.",
    stats: [{ label: "HP", value: "7" }],
  },
} as unknown as BoardModuleView;

const music = {
  id: "music",
  kind: "music",
  ref: { type: "track", trackId: "t1" },
  pinned: false,
  reason: "",
  addedBy: "agent",
  addedAt: "2026-12-13T00:00:00Z",
  updatedAt: "2026-12-13T00:00:00Z",
  x: 400,
  y: 0,
  w: 240,
  h: 120,
  content: { title: "Tavern" },
} as unknown as BoardModuleView;

const ZOOMS = [0.1, 0.3, 0.5, 1, 2];

describe("CockpitCanvas zoom and card actions", () => {
  let fixture: ComponentFixture<CockpitCanvas>;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection()],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function render(
    zoom: number,
    modules: BoardModuleView[] = [enemy, music],
  ): CockpitCanvas {
    fixture = TestBed.createComponent(CockpitCanvas);
    const board: Board = { modules, frames: [], links: [], highlightId: null };
    fixture.componentRef.setInput("board", board);
    fixture.componentRef.setInput("musicOn", true);
    fixture.detectChanges();
    fixture.componentInstance.zoom.set(zoom);
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  function cardEl(id: string): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector(
      `article.card[data-id="${id}"]`,
    ) as HTMLElement;
  }

  it("sets --inv-zoom to 1 / zoom on the world", () => {
    for (const zoom of ZOOMS) {
      render(zoom);
      const world = (fixture.nativeElement as HTMLElement).querySelector(".world") as HTMLElement;
      expect(parseFloat(world.style.getPropertyValue("--inv-zoom"))).toBeCloseTo(1 / zoom, 5);
    }
  });

  it("puts the action layer outside the body and the header", () => {
    for (const zoom of ZOOMS) {
      render(zoom);
      for (const id of ["enemy", "music"]) {
        const layer = cardEl(id).querySelector(".card-actions");
        if (!layer) continue;
        expect(layer.closest(".card-body")).toBeNull();
        expect(layer.closest("header")).toBeNull();
      }
    }
  });

  it("shows the action layer exactly when the card is big enough on screen", () => {
    const cases: Array<[string, BoardModuleView, number]> = [
      ["enemy", enemy, 1],
      ["music", music, 1],
    ];
    for (const zoom of ZOOMS) {
      render(zoom);
      for (const [id, mod, count] of cases) {
        const layer = cardEl(id).querySelector(".card-actions");
        expect(!!layer, `${id} at ${zoom}`).toBe(
          actionsVisible({ w: mod.w, h: mod.h }, zoom, count),
        );
      }
    }
  });

  it("applies the content level to the card body", () => {
    render(0.1);
    let body = cardEl("enemy");
    expect(body.querySelector(".subtitle")).toBeNull();
    expect(body.querySelector(".summary")).toBeNull();
    expect(body.querySelector(".stats")).toBeNull();

    render(0.3);
    body = cardEl("enemy");
    expect(body.querySelector(".subtitle")).toBeNull();
    expect(body.querySelector(".summary")).toBeNull();
    expect(body.querySelector(".stats")).toBeNull();

    render(0.5);
    body = cardEl("enemy");
    expect(body.querySelector(".subtitle")).not.toBeNull();
    expect(body.querySelector(".summary")).not.toBeNull();
    expect(body.querySelector(".stats")).toBeNull();

    render(1);
    body = cardEl("enemy");
    expect(body.querySelector(".stats")).not.toBeNull();
  });

  it("marks icon-level cards that show an action layer, and only those", () => {
    const plain = {
      ...enemy,
      id: "plain",
      kind: "location",
      ref: { type: "doc", path: "plain.md" },
      content: { title: "Plain" },
    } as unknown as BoardModuleView;

    render(0.3, [enemy, music, plain]);
    expect(cardEl("enemy").classList.contains("has-actions")).toBe(true);
    // The music card is 120 px tall: at 0.3 its 28 px button cannot fit, so it shows no layer.
    expect(cardEl("music").classList.contains("has-actions")).toBe(
      actionsVisible({ w: music.w, h: music.h }, 0.3, 1),
    );
    expect(cardEl("plain").classList.contains("has-actions")).toBe(false);

    for (const id of ["enemy", "music", "plain"]) {
      const lines = cardEl(id).style.getPropertyValue("--title-lines");
      expect(["0", "1", "2"]).toContain(lines.trim());
    }

    render(0.1, [enemy, music, plain]);
    expect(cardEl("enemy").classList.contains("has-actions")).toBe(false);
  });

  it("keeps a title line on an icon-level fight card, with the layer in the icon row", () => {
    for (const zoom of [0.1, 0.3]) {
      // An 87x60 px card on screen, in world units.
      const sized = {
        ...enemy,
        id: "sized",
        w: 87 / zoom,
        h: 60 / zoom,
      } as unknown as BoardModuleView;
      render(zoom, [sized]);
      const el = cardEl("sized");
      expect(el.getAttribute("data-detail"), `detail at ${zoom}`).toBe("icon");
      expect(el.classList.contains("has-actions"), `actions at ${zoom}`).toBe(true);
      expect(el.querySelector(".card-actions")?.classList.contains("at-top")).toBe(true);
      const lines = parseInt(el.style.getPropertyValue("--title-lines"), 10);
      expect(lines, `title lines at ${zoom}`).toBeGreaterThanOrEqual(1);
      expect(el.querySelector(".card-title")?.classList.contains("no-title")).toBe(false);
    }
  });
});
