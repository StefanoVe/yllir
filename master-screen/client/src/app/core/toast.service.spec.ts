import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastService } from "./toast.service";

describe("ToastService", () => {
  let service: ToastService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ToastService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("show sets the message", () => {
    service.show("Saved");
    expect(service.message()).toBe("Saved");
  });

  it("clears the message after the default time", () => {
    service.show("Saved");
    vi.advanceTimersByTime(2499);
    expect(service.message()).toBe("Saved");
    vi.advanceTimersByTime(1);
    expect(service.message()).toBeNull();
  });

  it("clears the message after a custom time", () => {
    service.show("Saved", 500);
    vi.advanceTimersByTime(499);
    expect(service.message()).toBe("Saved");
    vi.advanceTimersByTime(1);
    expect(service.message()).toBeNull();
  });

  it("a second show restarts the timer", () => {
    service.show("First", 1000);
    vi.advanceTimersByTime(800);
    service.show("Second", 1000);
    vi.advanceTimersByTime(800);
    expect(service.message()).toBe("Second");
    vi.advanceTimersByTime(200);
    expect(service.message()).toBeNull();
  });

  it("clear removes the message at once and cancels the timer", () => {
    service.show("Saved", 1000);
    service.clear();
    expect(service.message()).toBeNull();
    service.show("Again", 1000);
    vi.advanceTimersByTime(1000);
    expect(service.message()).toBeNull();
  });
});
