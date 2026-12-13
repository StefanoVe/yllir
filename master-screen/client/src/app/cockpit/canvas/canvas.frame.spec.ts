import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardModuleView, CockpitAction, Frame, FrameInput } from "@shared/cockpit-types";
import { I18n } from "../../i18n";
import { CockpitCanvas } from "./canvas";
import { intersects } from "./geometry";

function card(id: string, x: number, y: number): BoardModuleView {
  return {
    id,
    kind: "npc",
    ref: { type: "doc", path: `${id}.md` },
    pinned: false,
    reason: "",
    addedBy: "agent",
    addedAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-13T00:00:00Z",
    x,
    y,
    w: 240,
    h: 160,
    content: { title: id },
  } as unknown as BoardModuleView;
}

function frame(id: string, title: string): Frame {
  return {
    id,
    title,
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    addedBy: "agent",
    addedAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-13T00:00:00Z",
  } as Frame;
}

function board(modules: BoardModuleView[], frames: Frame[] = []): Board {
  return { modules, frames, links: [], highlightId: null };
}

describe("CockpitCanvas new frame", () => {
  let fixture: ComponentFixture<CockpitCanvas>;
  let component: CockpitCanvas;
  let emitted: CockpitAction[][];
  let i18n: I18n;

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
    i18n = TestBed.inject(I18n);
    fixture = TestBed.createComponent(CockpitCanvas);
    component = fixture.componentInstance;
    emitted = [];
    component.action.subscribe((actions) => emitted.push(actions));
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0), card("b", 300, 200)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function newFrameButton(scope: string): HTMLButtonElement {
    const label = i18n.t("boardManual.newFrame");
    const button = el().querySelector(
      `${scope} button[aria-label="${label}"]`,
    ) as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    return button as HTMLButtonElement;
  }

  function frameAdds(): FrameInput[] {
    return emitted
      .flat()
      .filter((action) => action.type === "frame.add")
      .map((action) => (action as { frame: FrameInput }).frame);
  }

  it("selection bar: emits one frame.add around the selected cards", () => {
    component.selection.set(new Set(["a", "b"]));
    fixture.detectChanges();

    newFrameButton(".context-bar").click();

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toHaveLength(1);
    const added = frameAdds();
    expect(added).toHaveLength(1);
    expect(added[0].title).toBe(i18n.t("boardManual.newFrameTitle"));
    expect(added[0]).not.toHaveProperty("near");
    // The frame's box covers both cards: a (0,0,240,160) and b (300,200,240,160).
    const x = added[0].x as number;
    const y = added[0].y as number;
    const w = added[0].w as number;
    const h = added[0].h as number;
    expect(x).toBeLessThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(0);
    expect(x + w).toBeGreaterThanOrEqual(540);
    expect(y + h).toBeGreaterThanOrEqual(360);
  });

  it("selection: once the frame appears, each selected card joins it in one action", () => {
    component.selection.set(new Set(["a", "b"]));
    fixture.detectChanges();
    newFrameButton(".context-bar").click();
    expect(emitted).toHaveLength(1);

    const title = i18n.t("boardManual.newFrameTitle");
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0), card("b", 300, 200)], [frame("new-frame", title)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();

    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toEqual([
      { type: "module.update", id: "a", patch: { frameId: "new-frame" } },
      { type: "module.update", id: "b", patch: { frameId: "new-frame" } },
    ]);
    expect(component.editing()).toEqual({ kind: "frame", id: "new-frame" });
  });

  it("toolbar with nothing selected: the new frame gets no card updates", () => {
    newFrameButton("nav.toolbar").click();
    const title = i18n.t("boardManual.newFrameTitle");
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("new-frame", title)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();

    const updates = emitted.flat().filter((a) => a.type === "module.update");
    expect(updates).toEqual([]);
    expect(component.editing()).toEqual({ kind: "frame", id: "new-frame" });
  });

  it("selection bar: no new frame button when only a frame is selected", () => {
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("f", "Room")]),
    );
    fixture.detectChanges();
    component.selection.set(new Set(["f"]));
    fixture.detectChanges();

    const label = i18n.t("boardManual.newFrame");
    expect(
      el().querySelector(`.context-bar button[aria-label="${label}"]`),
    ).toBeNull();
  });

  it("toolbar: with nothing selected emits an empty frame.add at the view centre", () => {
    newFrameButton("nav.toolbar").click();

    expect(emitted).toHaveLength(1);
    const added = frameAdds();
    expect(added).toHaveLength(1);
    expect(added[0].title).toBe(i18n.t("boardManual.newFrameTitle"));
    expect(typeof added[0].x).toBe("number");
    expect(typeof added[0].y).toBe("number");
    expect(added[0].w).toBe(320);
    expect(added[0].h).toBe(200);
    expect(added[0]).not.toHaveProperty("near");
  });

  it("toolbar with nothing selected: the empty frame does not cover a card at the view centre", () => {
    const viewCentre = () =>
      (component as unknown as { viewportCenterCanvas(): { x: number; y: number } })
        .viewportCenterCanvas();
    const c = viewCentre();
    fixture.componentRef.setInput(
      "board",
      board([card("centre", c.x - 120, c.y - 80)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    expect(viewCentre()).toEqual(c);

    newFrameButton("nav.toolbar").click();

    const added = frameAdds();
    expect(added).toHaveLength(1);
    const frameRect = {
      x: added[0].x as number,
      y: added[0].y as number,
      w: added[0].w as number,
      h: added[0].h as number,
    };
    const cardRect = { x: c.x - 120, y: c.y - 80, w: 240, h: 160 };
    expect(intersects(frameRect, cardRect)).toBe(false);
  });

  it("starts title editing on the new frame once it appears on the board", () => {
    newFrameButton("nav.toolbar").click();
    expect(component.editing()).toBeNull();

    const title = i18n.t("boardManual.newFrameTitle");
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("new-frame", title)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();

    expect(component.editing()).toEqual({ kind: "frame", id: "new-frame" });
  });

  it("new frame: the title input is focused with its whole text selected", () => {
    newFrameButton("nav.toolbar").click();

    const title = i18n.t("boardManual.newFrameTitle");
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("new-frame", title)]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();

    const input = el().querySelector(".frame-title-input") as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input?.selectionStart).toBe(0);
    expect(input?.selectionEnd).toBe(input?.value.length);
  });

  it("does not edit a frame that already existed with the same title", () => {
    const title = i18n.t("boardManual.newFrameTitle");
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("old", title)]),
    );
    fixture.detectChanges();
    newFrameButton("nav.toolbar").click();
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(component.editing()).toBeNull();
  });

  function toolbarGroups(): number[] {
    const toolbar = el().querySelector("nav.toolbar") as HTMLElement;
    expect(toolbar.querySelectorAll(":scope > .sep")).toHaveLength(2);

    const groups: number[] = [0];
    for (const child of Array.from(toolbar.children)) {
      if (child.classList.contains("sep")) groups.push(0);
      else if (child.tagName === "BUTTON" || child.classList.contains("kinds-menu"))
        groups[groups.length - 1] += 1;
    }
    return groups;
  }

  it("toolbar has three groups split by exactly two separators: 5 view, 7 add (music off), 2 layout", () => {
    expect(toolbarGroups()).toEqual([5, 7, 2]);
  });

  it("toolbar add group gains the music kind when musicOn is set", () => {
    fixture.componentRef.setInput("musicOn", true);
    fixture.detectChanges();
    expect(toolbarGroups()).toEqual([5, 8, 2]);
  });

  it("both new frame buttons carry the aria-label", () => {
    expect(newFrameButton("nav.toolbar")).toBeTruthy();
    component.selection.set(new Set(["a"]));
    fixture.detectChanges();
    expect(newFrameButton(".context-bar")).toBeTruthy();
  });
});
