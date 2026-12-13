import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardModuleView } from "@shared/cockpit-types";
import { BoardViewService } from "../board-view.service";
import { CockpitCanvas } from "./canvas";

function card(id: string, content: Record<string, unknown> = {}): BoardModuleView {
  return {
    id,
    kind: "npc",
    ref: { type: "doc", path: `${id}.md` },
    pinned: false,
    reason: "",
    addedBy: "agent",
    addedAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-13T00:00:00Z",
    x: 100,
    y: 100,
    w: 200,
    h: 120,
    content: { title: id, ...content },
  } as unknown as BoardModuleView;
}

function board(modules: BoardModuleView[]): Board {
  return { modules, frames: [], links: [], highlightId: null };
}

describe("CockpitCanvas board view", () => {
  let fixture: ComponentFixture<CockpitCanvas>;
  let view: BoardViewService;

  beforeEach(() => {
    // jsdom has no ResizeObserver; the canvas only needs it to observe its size.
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
    view = TestBed.inject(BoardViewService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function render(modules: BoardModuleView[]): CockpitCanvas {
    fixture = TestBed.createComponent(CockpitCanvas);
    fixture.componentRef.setInput("board", board(modules));
    fixture.detectChanges();
    TestBed.flushEffects();
    return fixture.componentInstance;
  }

  it("publishes the centre after a zoom change", () => {
    const canvas = render([card("a")]);
    const setCenter = vi.spyOn(view, "setCenter");
    canvas.zoom.set(2);
    TestBed.flushEffects();
    expect(setCenter).toHaveBeenCalled();
  });

  it("centres a pending focus card once and clears it", () => {
    const canvas = render([card("a"), card("b")]);
    vi.spyOn(canvas as unknown as { measure: () => unknown }, "measure").mockReturnValue({
      width: 800,
      height: 600,
    });
    const centerOn = vi.spyOn(canvas, "centerOn");
    view.focusLater("b");
    TestBed.flushEffects();
    fixture.detectChanges();
    expect(centerOn).toHaveBeenCalledTimes(1);
    expect(centerOn).toHaveBeenCalledWith("b");
    expect(view.pendingFocus()).toBeNull();
  });

  it("shows the master icon with its label on a master card", () => {
    const canvas = render([card("secret", { master: true }), card("open")]);
    fixture.detectChanges();
    const label = canvas.i18n.t("boardManual.masterOnly");
    const icons = (fixture.nativeElement as HTMLElement).querySelectorAll("ui-icon.master");
    expect(icons.length).toBe(1);
    expect(icons[0].getAttribute("title")).toBe(label);
    expect(icons[0].getAttribute("aria-label")).toBe(label);
  });

  it("shows the fallback note on a fallback card", () => {
    const canvas = render([card("loose", { fallback: true }), card("plain")]);
    fixture.detectChanges();
    const notes = (fixture.nativeElement as HTMLElement).querySelectorAll("p.fallback-note");
    expect(notes.length).toBe(1);
    expect(notes[0].textContent?.trim()).toBe(canvas.i18n.t("boardManual.sectionShown"));
  });
});
