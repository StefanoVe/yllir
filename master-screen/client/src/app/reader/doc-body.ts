import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import {
  Component,
  DestroyRef,
  computed,
  ElementRef,
  ViewEncapsulation,
  afterRenderEffect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { EyeOff, LucideAngularModule } from 'lucide-angular';
import type { DocBlock } from '@shared/types';
import { I18n, type TranslationKey } from '../i18n';
import { currentTheme, drawDiagrams, loadMermaidEngine, watchTheme } from './mermaid';

/** What the board gets when the master adds a passage, a section or an image from the text. */
export interface BoardAddEvent {
  anchor?: string;
  block?: { n: number };
  image?: string;
}

const BOARD_PLUS_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

/**
 * The text of a document: its blocks in order. Master blocks are marked with an icon, a tint,
 * a left border and a visually hidden label. The HTML is the server's sanitized output.
 */
@Component({
  selector: 'ms-doc-body',
  imports: [LucideAngularModule],
  // Global on purpose: the body is server HTML, which component styles cannot reach.
  encapsulation: ViewEncapsulation.None,
  styleUrl: './doc-body.css',
  host: { '[class.board-icons]': 'boardIcons()' },
  template: `
    @for (block of blocks(); track $index) {
      <section class="block" [class.block-master]="block.kind === 'master'">
        @if (block.kind === 'master') {
          <div class="master-mark">
            <span class="mark-icon" role="img" [attr.title]="masterLabel()" [attr.aria-label]="masterLabel()">
              <lucide-angular [img]="icons.EyeOff" [size]="16" aria-hidden="true" />
            </span>
            <span class="sr-only">{{ masterLabel() }}</span>
          </div>
        }
        <div class="block-body" [innerHTML]="boardIcons() ? boardHtml()[$index] : block.html"></div>
      </section>
    }
  `,
})
export class DocBody {
  private readonly i18n = inject(I18n);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly icons = { EyeOff };
  readonly blocks = input.required<DocBlock[]>();
  /** Board mode: adds a small button to each addressable block, heading and image. Off = unchanged text. */
  readonly boardIcons = input(false);
  /** Emitted when a board button is clicked (or activated with Enter or Space). */
  readonly add = output<BoardAddEvent>();
  /**
   * Board mode only: Angular's HTML sanitizer drops the data-block and data-block-anchor attributes the board
   * needs. The HTML is already sanitized by the server, so it is trusted here. Cached, so the DOM is not reset
   * on every change detection; the standalone reader keeps the sanitized binding.
   */
  readonly boardHtml = computed<SafeHtml[]>(() =>
    this.boardIcons() ? this.blocks().map((block) => this.sanitizer.bypassSecurityTrustHtml(block.html)) : [],
  );
  /** Bumped when the effective theme changes, so the diagrams are drawn again. */
  private readonly themeTick = signal(0);

  constructor() {
    const stop = watchTheme(() => this.themeTick.update((value) => value + 1));
    inject(DestroyRef).onDestroy(stop);
    // Runs after each render of the blocks and after each theme change; diagrams are
    // only drawn (and mermaid only loaded) when the document has one.
    afterRenderEffect(() => {
      this.blocks();
      this.themeTick();
      const board = this.boardIcons();
      untracked(() => {
        if (board) this.addBoardButtons();
        else this.removeBoardButtons();
        void drawDiagrams(this.host.nativeElement, {
          engine: loadMermaidEngine,
          theme: currentTheme,
          errorText: this.i18n.t('reader.diagramError'),
        });
      });
    });
  }

  masterLabel(): string {
    return this.i18n.t('reader.masterOnly');
  }

  /** Adds one button per addressable element that has none yet. Re-rendered HTML is new DOM, so it is marked again. */
  private addBoardButtons(): void {
    const root = this.host.nativeElement;
    const targets = root.querySelectorAll<HTMLElement>(
      '[data-block]:not([data-board-ready]), h1[id]:not([data-board-ready]), h2[id]:not([data-board-ready]), ' +
        'h3[id]:not([data-board-ready]), h4[id]:not([data-board-ready]), h5[id]:not([data-board-ready]), ' +
        'h6[id]:not([data-board-ready])',
    );
    for (const el of Array.from(targets)) {
      el.dataset['boardReady'] = '';
      const button = this.makeBoardButton(el);
      if (!button) continue;
      if (el.tagName === 'IMG') {
        el.parentElement?.insertBefore(button, el);
      } else if (el.tagName === 'TR') {
        const cell = (el as HTMLTableRowElement).cells[0];
        if (cell) cell.prepend(button);
        else continue;
      } else {
        el.prepend(button);
      }
    }
  }

  private removeBoardButtons(): void {
    const root = this.host.nativeElement;
    root.querySelectorAll('.board-add').forEach((button) => button.remove());
    root.querySelectorAll<HTMLElement>('[data-board-ready]').forEach((el) => delete el.dataset['boardReady']);
  }

  private makeBoardButton(el: HTMLElement): HTMLButtonElement | null {
    let label: string;
    let payload: BoardAddEvent;
    const anchor = el.getAttribute('data-block-anchor') ?? '';
    const n = Number(el.getAttribute('data-block'));
    if (/^H[1-6]$/.test(el.tagName)) {
      label = this.i18n.t('boardManual.addSection');
      payload = { anchor: el.id };
    } else if (el.tagName === 'IMG') {
      label = this.i18n.t('boardManual.addImage');
      payload = {
        image: el.getAttribute('src') ?? '',
        ...(anchor ? { anchor } : {}),
        block: { n },
      };
    } else {
      label = this.i18n.t('boardManual.addBlock');
      payload = { ...(anchor ? { anchor } : {}), block: { n } };
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'board-add';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = BOARD_PLUS_SVG;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      this.add.emit(payload);
    });
    return button;
  }
}
