import { Component, inject } from "@angular/core";
import { ToastService } from "./toast.service";

/**
 * A small status pill at the bottom centre of the viewport. Rendered once by the shell, so it
 * also shows over the cockpit document window. No buttons; the text is announced politely.
 * The fade-in is off under reduced motion. z-index sits above the modals (55).
 */
@Component({
  selector: "ms-toast",
  template: `
    @if (toast.message(); as text) {
      <div class="ms-toast" role="status" aria-live="polite">{{ text }}</div>
    }
  `,
  styles: `
    .ms-toast {
      position: fixed;
      left: 50%;
      bottom: var(--space-4, 24px);
      transform: translateX(-50%);
      z-index: 60;
      box-sizing: border-box;
      max-width: min(90vw, 480px);
      padding: var(--space-2, 8px) var(--space-3, 16px);
      border-radius: var(--radius-sm, 6px);
      background: var(--color-current-bg);
      color: var(--color-current-text);
      font-size: var(--font-size-sm, 14px);
      line-height: 1.4;
      text-align: center;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
      pointer-events: none;
      animation: ms-toast-in 160ms ease-out;
    }

    @keyframes ms-toast-in {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .ms-toast {
        animation: none;
      }
    }

    :host-context([data-motion="reduced"]) .ms-toast {
      animation: none;
    }
  `,
})
export class Toast {
  readonly toast = inject(ToastService);
}
