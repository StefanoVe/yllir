import { describe, expect, it } from "vitest";
import {
  ACTION_PAD_PX,
  ACTION_SIZE_PX,
  actionsVisible,
  contentFor,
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
