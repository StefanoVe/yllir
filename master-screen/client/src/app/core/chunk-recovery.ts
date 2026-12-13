import { NavigationError, Router } from '@angular/router';
import { filter } from 'rxjs';

export const CHUNK_GUARD_KEY = 'yllir.chunkReload';
export const CHUNK_GUARD_MS = 30_000;

const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i;

const FALLBACK_TEXT = {
  it: 'Lo schermo non è riuscito ad aprirsi. Chiudi questa finestra e riapri Yllir dalla sua icona.',
  en: 'The screen could not open. Close this window and open Yllir again from its icon.',
} as const;

export interface ChunkRecoveryDeps {
  /** Null when storage cannot be reached: the page then reloads without a guard. */
  storage: Storage | null;
  now: () => number;
  reload: () => void;
  showFallback: () => void;
}

/** True when the error comes from a lazy chunk that could not be loaded. */
export function isChunkLoadError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null | undefined)?.message ?? error;
  return CHUNK_ERROR.test(String(message));
}

/** Adds the fallback overlay to the page unless it is already there, then shows it. */
function showFallbackOverlay(): void {
  if (!document.querySelector('.ms-boot-fallback')) {
    const box = document.createElement('div');
    box.className = 'ms-boot-fallback';
    box.setAttribute('role', 'alert');
    for (const lang of ['it', 'en'] as const) {
      const p = document.createElement('p');
      p.lang = lang;
      p.textContent = FALLBACK_TEXT[lang];
      box.appendChild(p);
    }
    document.body.appendChild(box);
  }
  document.body.dataset['fallback'] = '1';
}

export function defaultChunkRecoveryDeps(): ChunkRecoveryDeps {
  return {
    get storage(): Storage | null {
      try {
        return sessionStorage;
      } catch {
        return null;
      }
    },
    now: () => Date.now(),
    reload: () => location.reload(),
    showFallback: showFallbackOverlay,
  };
}

/**
 * Reloads once per CHUNK_GUARD_MS. A second chunk failure inside that time shows the
 * fallback message instead of reloading again.
 */
export function recoverFromChunkError(deps: ChunkRecoveryDeps = defaultChunkRecoveryDeps()): 'reload' | 'fallback' {
  const now = deps.now();
  let last: number | null = null;
  try {
    const raw = deps.storage?.getItem(CHUNK_GUARD_KEY);
    if (raw != null && raw !== '' && Number.isFinite(Number(raw))) last = Number(raw);
  } catch {
    last = null;
  }
  if (last !== null && now - last < CHUNK_GUARD_MS) {
    deps.showFallback();
    return 'fallback';
  }
  try {
    deps.storage?.setItem(CHUNK_GUARD_KEY, String(now));
  } catch {
    // Storage unavailable: reload anyway, without the guard.
  }
  deps.reload();
  return 'reload';
}

/** Subscribes to the router's navigation errors and recovers from lazy chunk failures. */
export function installChunkRecovery(router: Router, deps?: ChunkRecoveryDeps): void {
  router.events
    .pipe(filter((e): e is NavigationError => e instanceof NavigationError))
    .subscribe((e) => {
      if (isChunkLoadError(e.error)) recoverFromChunkError(deps);
    });
}
