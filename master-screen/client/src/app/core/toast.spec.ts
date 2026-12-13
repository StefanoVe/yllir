import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Toast } from "./toast";
import { ToastService } from "./toast.service";

describe("ms-toast", () => {
  let toast: ToastService;
  let host: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [Toast] });
    toast = TestBed.inject(ToastService);
    const fixture = TestBed.createComponent(Toast);
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it("renders nothing when there is no message", () => {
    expect(host.querySelector("[role=status]")).toBeNull();
    expect(host.textContent?.trim()).toBe("");
  });

  it("renders the message with role=status and aria-live=polite", () => {
    toast.show("Document saved");
    TestBed.tick();
    const el = host.querySelector<HTMLElement>("[role=status]");
    expect(el).not.toBeNull();
    expect(el?.getAttribute("aria-live")).toBe("polite");
    expect(el?.textContent?.trim()).toBe("Document saved");
  });

  it("has no buttons", () => {
    toast.show("Document saved");
    TestBed.tick();
    expect(host.querySelectorAll("button").length).toBe(0);
  });
});
