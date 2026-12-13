// The decision of --exit-when-closed: stop the server once no browser window has been open for a grace period.
// Only after a window was seen once, so a server nobody opened stays up. Owner: server skeleton.

export interface ExitWatchDeps {
  isAlive: () => boolean;
  onChange: (cb: () => void) => void;
  graceMs: number;
  checkEveryMs: number;
  shutdown: () => void;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  setEvery?: typeof setInterval;
}

/** Stops the server graceMs after no window is alive; cancelled when one is alive again. Only after a window was seen once. */
export function watchExitWhenClosed(deps: ExitWatchDeps): () => void {
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;
  const setEvery = deps.setEvery ?? setInterval;
  let sawWindow = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = (): void => {
    if (deps.isAlive()) {
      sawWindow = true;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      return;
    }
    if (sawWindow && timer === null) {
      timer = setTimer(() => {
        timer = null;
        deps.shutdown();
      }, deps.graceMs);
    }
  };

  deps.onChange(check);
  // Presence expires with time, without any event: the interval is the only trigger for that.
  const every = setEvery(check, deps.checkEveryMs);
  (every as { unref?: () => void }).unref?.();

  return () => {
    clearInterval(every);
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
}
