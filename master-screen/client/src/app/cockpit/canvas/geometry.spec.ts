import { describe, expect, it } from "vitest";
import {
  ACTION_PAD_PX,
  ACTION_SIZE_PX,
  actionsVisible,
  contentFor,
  nearestFreeSpot,
} from "./geometry";

describe("actionsVisible", () => {
  const card = { w: 240, h: 160 };

  it("uses the 28px button and 8px padding constants", () => {
    expect(ACTION_SIZE_PX).toBe(28);
    expect(ACTION_PAD_PX).toBe(8);
  });

  it("is false without actions", () => {
    expect(actionsVisible(card, 1, 0)).toBe(false);
  });

  it("needs the card to hold the buttons with their padding on screen", () => {
    // One button: 28 + 2*8 = 44 px on screen, width 1*28 + 2*8 = 44 px.
    expect(actionsVisible(card, 0.1, 1)).toBe(false);
    expect(actionsVisible(card, 0.3, 1)).toBe(true);
  });

  it("grows the width needed with the number of buttons", () => {
    // Two buttons: 2*28 + 3*8 = 80 px on screen.
    expect(actionsVisible(card, 0.3, 2)).toBe(false); // 72 px wide
    expect(actionsVisible(card, 0.34, 2)).toBe(true); // 81.6 px wide
  });

  it("needs the card to be at least 44px tall on screen", () => {
    expect(actionsVisible({ w: 240, h: 40 }, 1, 1)).toBe(false);
    expect(actionsVisible({ w: 240, h: 44 }, 1, 1)).toBe(true);
  });
});

describe("contentFor", () => {
  it("icon shows only the thumbnail", () => {
    expect(contentFor("icon")).toEqual({
      subtitle: false,
      summary: false,
      summaryLines: null,
      stats: false,
      thumb: true,
    });
  });

  it("compact shows subtitle and a three-line summary, no stats", () => {
    expect(contentFor("compact")).toEqual({
      subtitle: true,
      summary: true,
      summaryLines: 3,
      stats: false,
      thumb: true,
    });
  });

  it("full shows everything with no line limit", () => {
    expect(contentFor("full")).toEqual({
      subtitle: true,
      summary: true,
      summaryLines: null,
      stats: true,
      thumb: true,
    });
  });
});

describe("nearestFreeSpot", () => {
  it("returns the centred spot when nothing is in the way", () => {
    expect(nearestFreeSpot({ x: 500, y: 300 }, { w: 320, h: 200 }, [])).toEqual({
      x: 340,
      y: 200,
    });
  });

  it("moves a spot covered by a card to the nearest free one, clear of the card", () => {
    // Card centred on the origin: 240x160. A 320x200 rect centred on the origin
    // overlaps it. Nearest free spot with a 24 px gap: straight above or below the
    // card, its top edge 24 px below the card's bottom (y = 80 + 24 = 104 at least).
    const card = { x: -120, y: -80, w: 240, h: 160 };
    const spot = nearestFreeSpot({ x: 0, y: 0 }, { w: 320, h: 200 }, [card]);
    expect(spot).toEqual({ x: -160, y: 116 });
    const overlapsCard =
      spot.x < card.x + card.w + 24 &&
      card.x < spot.x + 320 + 24 &&
      spot.y < card.y + card.h + 24 &&
      card.y < spot.y + 200 + 24;
    expect(overlapsCard).toBe(false);
  });

  it("returns the centred spot when every ring is blocked", () => {
    const huge = { x: -100000, y: -100000, w: 200000, h: 200000 };
    expect(nearestFreeSpot({ x: 0, y: 0 }, { w: 320, h: 200 }, [huge])).toEqual({
      x: -160,
      y: -100,
    });
  });
});
