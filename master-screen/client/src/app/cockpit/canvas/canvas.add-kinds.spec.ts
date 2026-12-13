import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "@shared/cockpit-types";
import { I18n } from "../../i18n";
import { MODULE_KINDS } from "../board/module-kinds";
import { Icon } from "../support/icon";
import { CockpitCanvas } from "./canvas";

function board(): Board {
  return { modules: [], frames: [], links: [], highlightId: null } as unknown as Board;
}

/** Toolbar controls in DOM order, the menu popup excluded. */
function toolbarButtons(fixture: ComponentFixture<CockpitCanvas>): HTMLButtonElement[] {
  const nav = fixture.nativeElement.querySelector("nav.toolbar") as HTMLElement;
  return Array.from(nav.querySelectorAll<HTMLButtonElement>("button")).filter(
    (button) => !button.closest("[role=menu]"),
  );
}

function labels(fixture: ComponentFixture<CockpitCanvas>): string[] {
  return toolbarButtons(fixture).map((button) => button.getAttribute("aria-label") ?? "");
}

function buttonFor(fixture: ComponentFixture<CockpitCanvas>, label: string): HTMLButtonElement {
  const found = toolbarButtons(fixture).find(
    (button) => button.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`no toolbar button ${label}`);
  return found;
}

function menuButton(fixture: ComponentFixture<CockpitCanvas>): HTMLButtonElement {
  return fixture.nativeElement.querySelector(
    "nav.toolbar [aria-haspopup=menu]",
  ) as HTMLButtonElement;
}

function menuItems(fixture: ComponentFixture<CockpitCanvas>): HTMLButtonElement[] {
  return Array.from(
    fixture.nativeElement.querySelectorAll("[role=menu] [role=menuitem]"),
  ) as HTMLButtonElement[];
}

/** Lets pending afterNextRender callbacks and timers run. */
async function settle(fixture: ComponentFixture<CockpitCanvas>): Promise<void> {
  fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  await fixture.whenStable();
}

function key(el: HTMLElement, k: string): void {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
}

describe("CockpitCanvas add kinds toolbar", () => {
  let fixture: ComponentFixture<CockpitCanvas>;
  let component: CockpitCanvas;
  let i18n: I18n;

  function create(musicOn: boolean): void {
    fixture = TestBed.createComponent(CockpitCanvas);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("board", board());
    fixture.componentRef.setInput("musicOn", musicOn);
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
  }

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
  });

  afterEach(() => {
    fixture?.destroy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lists the add kinds between sheet and note, with music when it is on", () => {
    create(true);
    const expected = [
      "liveAgent.canvas.zoomOut",
      "liveAgent.canvas.zoomReset",
      "liveAgent.canvas.zoomIn",
      "liveAgent.canvas.fitAll",
      "liveAgent.canvas.goHighlight",
      "liveAgent.canvas.addSheet",
      "boardManual.addCreature",
      "boardManual.addCharacter",
      "boardManual.addPlace",
      "boardManual.addMusic",
      "boardManual.moreKinds",
      "liveAgent.canvas.addNote",
      "boardManual.newFrame",
      "liveAgent.canvas.arrange",
      "liveAgent.canvas.minimap",
    ].map((key) => i18n.t(key as never));
    expect(labels(fixture)).toEqual(expected);
    expect(labels(fixture)).toHaveLength(15);
  });

  it("hides the music kind when music is off", () => {
    create(false);
    const all = labels(fixture);
    expect(all).toHaveLength(14);
    expect(all).not.toContain(i18n.t("boardManual.addMusic"));
    expect(all).toContain(i18n.t("boardManual.addCreature"));
  });

  it("emits addKind with the kind and numeric coordinates when the creature button is clicked", () => {
    create(false);
    const emitted: unknown[] = [];
    component.addKind.subscribe((value) => emitted.push(value));
    buttonFor(fixture, i18n.t("boardManual.addCreature")).click();
    expect(emitted).toHaveLength(1);
    const value = emitted[0] as { kind: string; x: unknown; y: unknown };
    expect(value.kind).toBe("enemy");
    expect(typeof value.x).toBe("number");
    expect(typeof value.y).toBe("number");
  });

  it("shows each kind button with the icon of its kind", () => {
    create(true);
    const kinds = ["enemy", "npc", "location", "music"] as const;
    const labelsByKind = {
      enemy: "boardManual.addCreature",
      npc: "boardManual.addCharacter",
      location: "boardManual.addPlace",
      music: "boardManual.addMusic",
    } as const;
    for (const kind of kinds) {
      const button = buttonFor(fixture, i18n.t(labelsByKind[kind]));
      const icon = fixture.debugElement
        .queryAll(By.directive(Icon))
        .find((el) => button.contains(el.nativeElement));
      expect(icon, kind).toBeTruthy();
      expect((icon!.componentInstance as Icon).name).toBe(MODULE_KINDS[kind].icon);
    }
  });

  it("opens the more-kinds menu with the seven other kinds in order", async () => {
    create(true);
    const button = menuButton(fixture);
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(fixture.nativeElement.querySelector("[role=menu]")).toBeNull();

    button.click();
    await settle(fixture);

    expect(menuButton(fixture).getAttribute("aria-expanded")).toBe("true");
    const items = menuItems(fixture);
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual(
      [
        "boardManual.addPc",
        "boardManual.addItem",
        "boardManual.addLore",
        "boardManual.addPlot",
        "boardManual.addMap",
        "boardManual.addBattlemap",
        "boardManual.addArchiveImage",
      ].map((key) => i18n.t(key as never)),
    );
  });

  it("moves focus with the arrow keys and emits the kind on Enter, then closes", async () => {
    create(true);
    menuButton(fixture).click();
    await settle(fixture);

    const menu = fixture.nativeElement.querySelector("[role=menu]") as HTMLElement;
    const items = menuItems(fixture);
    expect(document.activeElement).toBe(items[0]);

    key(menu, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);

    const emitted: unknown[] = [];
    component.addKind.subscribe((value) => emitted.push(value));
    key(items[1], "Enter");
    await settle(fixture);

    expect(emitted).toHaveLength(1);
    expect((emitted[0] as { kind: string }).kind).toBe("item");
    expect(fixture.nativeElement.querySelector("[role=menu]")).toBeNull();
    expect(menuButton(fixture).getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on Escape and gives focus back to the menu button", async () => {
    create(true);
    menuButton(fixture).click();
    await settle(fixture);

    const menu = fixture.nativeElement.querySelector("[role=menu]") as HTMLElement;
    key(menu, "Escape");
    await settle(fixture);

    expect(fixture.nativeElement.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(menuButton(fixture));
  });

  it("translates the new button labels when the language changes", () => {
    create(true);
    const added = [
      "boardManual.addCreature",
      "boardManual.addCharacter",
      "boardManual.addPlace",
      "boardManual.addMusic",
      "boardManual.moreKinds",
    ] as const;

    i18n.setLanguage("en");
    fixture.detectChanges();
    const english = added.map((key) => i18n.t(key));
    expect(english.every((label) => label.length > 0)).toBe(true);
    expect(labels(fixture)).toContain(english[0]);

    i18n.setLanguage("it");
    fixture.detectChanges();
    const italian = added.map((key) => i18n.t(key));
    expect(italian.every((label) => label.length > 0)).toBe(true);
    expect(italian[0]).not.toBe(english[0]);
    expect(labels(fixture)).toContain(italian[0]);
    expect(labels(fixture)).not.toContain(english[0]);
  });
});
