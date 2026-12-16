import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardModuleView, CockpitAction, Frame } from "@shared/cockpit-types";
import { CockpitCanvas } from "./canvas";
// Node reads the stylesheet from disk: the ?raw import is not text in this bundler.
import { readFileSync } from "node:fs";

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
    x: 600,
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

function pointerDown(target: Element, shiftKey: boolean): PointerEvent {
  const init = {
    bubbles: true,
    cancelable: true,
    shiftKey,
    clientX: 10,
    clientY: 10,
    pointerId: 1,
    button: 0,
  };
  const event =
    typeof PointerEvent === "function"
      ? new PointerEvent("pointerdown", init)
      : (new MouseEvent("pointerdown", init) as PointerEvent);
  target.dispatchEvent(event);
  return event;
}

/** Puts a real text selection on some page text, so a clear is observable. */
function selectSomeText(): void {
  const p = document.createElement("p");
  p.textContent = "some selectable text";
  document.body.appendChild(p);
  const range = document.createRange();
  range.selectNodeContents(p);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  expect(window.getSelection()?.toString()).toBe("some selectable text");
  p.remove();
}

/** The test runner runs in Node; only its working directory is typed here. */
declare const process: { cwd(): string };

/** The stylesheet text, read from the client folder the test runs in: jsdom does not compute its rules. */
const cssText: string = readFileSync(`${process.cwd()}/src/app/cockpit/canvas/canvas.css`, "utf8");

describe("CockpitCanvas text selection", () => {
  let fixture: ComponentFixture<CockpitCanvas>;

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
    fixture = TestBed.createComponent(CockpitCanvas);
    fixture.componentRef.setInput(
      "board",
      board([card("a", 0, 0)], [frame("f1", "Scene")]),
    );
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
  });

  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function surface(): HTMLElement {
    const surfaceEl = el().querySelector(".surface");
    expect(surfaceEl).not.toBeNull();
    return surfaceEl as HTMLElement;
  }

  for (const shiftKey of [false, true]) {
    const label = shiftKey ? "with shift" : "without shift";

    it(`pointerdown on a card ${label} prevents the default and clears the text selection`, () => {
      const cardEl = el().querySelector('.card[data-id="a"]');
      expect(cardEl).not.toBeNull();
      selectSomeText();

      const event = pointerDown(cardEl as Element, shiftKey);

      expect(event.defaultPrevented).toBe(true);
      expect(window.getSelection()?.toString()).toBe("");
    });

    it(`pointerdown on a frame's empty area ${label} prevents the default and clears the text selection`, () => {
      const frameEl = el().querySelector('section.frame[data-id="f1"]');
      expect(frameEl).not.toBeNull();
      selectSomeText();

      const event = pointerDown(frameEl as Element, shiftKey);

      expect(event.defaultPrevented).toBe(true);
      expect(window.getSelection()?.toString()).toBe("");
    });
  }

  it("after a press on a card, the board has focus and Delete still removes the card", () => {
    const emitted: CockpitAction[][] = [];
    fixture.componentInstance.action.subscribe((actions) => emitted.push(actions));
    const cardEl = el().querySelector('.card[data-id="a"]');
    expect(cardEl).not.toBeNull();

    pointerDown(cardEl as Element, false);

    expect(document.activeElement).toBe(surface());
    surface().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }),
    );
    expect(emitted.flat()).toContainEqual({ type: "module.remove", id: "a" });
  });

  it("pointerdown on an editing field is not default-prevented", () => {
    const header = el().querySelector(".frame-title") as HTMLElement | null;
    expect(header).not.toBeNull();
    header?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    fixture.detectChanges();

    let input = el().querySelector(".frame-title-input") as HTMLInputElement | null;
    if (!input) {
      // Rename did not open: put a field inside the canvas root instead.
      input = document.createElement("input");
      surface().appendChild(input);
    }

    const event = pointerDown(input, false);

    expect(event.defaultPrevented).toBe(false);
  });

  it("CSS: the canvas surface does not select text, and fields keep their selection", () => {
    const surfaceRule = /\.surface\s*\{[^}]*\}/.exec(cssText)?.[0] ?? "";
    expect(surfaceRule).toMatch(/(^|[\s;{])user-select:\s*none/);
    expect(surfaceRule).toMatch(/-webkit-user-select:\s*none/);

    const fieldRule = /\.surface\s+(input|textarea)[^{]*\{[^}]*user-select:\s*text/.exec(cssText);
    expect(fieldRule).not.toBeNull();
    expect(cssText).toMatch(/\[contenteditable\][^{]*\{[^}]*user-select:\s*text/);
  });
});
