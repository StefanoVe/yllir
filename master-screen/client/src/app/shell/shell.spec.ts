import { provideZonelessChangeDetection, signal, type WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Route } from '@angular/router';
import { EMPTY, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleId, ScreenSettings } from '@shared/types';
import { LiveService } from '../core/live.service';
import { DEFAULT_SCREEN_SETTINGS, SettingsService } from '../core/settings.service';
import { StatusService } from '../core/status.service';
import { WindowRoleService, type WaitingReason, type WindowRole } from '../core/window-role.service';
import { Shell } from './shell';

interface Harness {
  fixture: ComponentFixture<Shell>;
  settings: WritableSignal<ScreenSettings>;
  loaded: WritableSignal<boolean>;
  router: Router;
  live: { connected: WritableSignal<boolean>; updateReady: WritableSignal<boolean>; otherCampaign: WritableSignal<boolean>; reload: ReturnType<typeof vi.fn> };
  windowRole: { role: WritableSignal<WindowRole>; waitingReason: WritableSignal<WaitingReason>; useHere: ReturnType<typeof vi.fn> };
  screenOutdated: WritableSignal<{ screenOutdated: boolean } | null>;
}

const ALL_MODULES: Record<ModuleId, boolean> = { music: true, encyclopedia: true } as Record<ModuleId, boolean>;

/** Builds the shell with fake status, live and settings services. Settings start from the defaults, then `tweak` applies. */
function create(
  modules: Record<ModuleId, boolean>,
  tweak?: (settings: ScreenSettings) => void,
  options: { loaded?: boolean; routes?: Route[]; initialUrl?: string } = {},
): Harness {
  const initial = structuredClone(DEFAULT_SCREEN_SETTINGS);
  tweak?.(initial);
  const settings = signal<ScreenSettings>(initial);
  const loaded = signal(options.loaded ?? true);
  const screenOutdated = signal<{ screenOutdated: boolean } | null>(null);
  const status = {
    campaign: signal({ name: 'Test campaign', slug: 'test', language: 'en' }),
    modules: signal<Record<ModuleId, boolean>>(modules),
    status: screenOutdated,
  };
  const live = {
    on: () => EMPTY as Observable<unknown>,
    resync$: EMPTY,
    connected: signal(true),
    updateReady: signal(false),
    otherCampaign: signal(false),
    reload: vi.fn(),
  };
  const windowRole = {
    role: signal<WindowRole>('main'),
    waitingReason: signal<WaitingReason>('other-window'),
    useHere: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter(options.routes ?? []),
      { provide: StatusService, useValue: status as unknown as StatusService },
      { provide: LiveService, useValue: live as unknown as LiveService },
      { provide: WindowRoleService, useValue: windowRole as unknown as WindowRoleService },
      { provide: SettingsService, useValue: { settings, loaded } as unknown as SettingsService },
    ],
  });
  const fixture = TestBed.createComponent(Shell);
  fixture.detectChanges();
  const router = TestBed.inject(Router);
  // The initial navigation is started by hand (TestBed does not do it); it ends asynchronously.
  if (options.initialUrl !== undefined) void router.navigateByUrl(options.initialUrl);
  return { fixture, settings, loaded, router, live, windowRole, screenOutdated };
}

function setup(music: boolean): ComponentFixture<Shell> {
  return setupModules({ music, encyclopedia: false });
}

function setupModules(flags: Record<ModuleId, boolean>): ComponentFixture<Shell> {
  return create(flags).fixture;
}

function railHrefs(fixture: ComponentFixture<Shell>): (string | null)[] {
  return [...fixture.nativeElement.querySelectorAll('nav .rail-item')].map((item) =>
    (item as HTMLElement).tagName === 'A' ? (item as HTMLAnchorElement).getAttribute('href') : (item as HTMLElement).getAttribute('aria-label'),
  );
}

describe('Shell music entry', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the music icon in the rail when the module is on', () => {
    const fixture = setup(true);
    const link = fixture.nativeElement.querySelector('a[href="/music"]') as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link?.getAttribute('aria-label')).toBe('Music');
  });

  it('hides the music icon when the module is off', () => {
    const fixture = setup(false);
    expect(fixture.nativeElement.querySelector('a[href="/music"]')).toBeNull();
  });

  it('shows the music bar at the bottom when the module is on, even with nothing playing', () => {
    const fixture = setup(true);
    expect(fixture.nativeElement.querySelector('ms-music-dock .dock')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('ms-music-dock .browse-btn')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('main.has-dock')).not.toBeNull();
  });

  it('shows no music bar when the module is off and nothing is loaded', () => {
    const fixture = setup(false);
    expect(fixture.nativeElement.querySelector('ms-music-dock .dock')).toBeNull();
    expect(fixture.nativeElement.querySelector('main.has-dock')).toBeNull();
  });

  it('hides the music icon when rail.music is off, and keeps the dock when dock is always', () => {
    const { fixture } = create({ music: true, encyclopedia: false }, (s) => {
      s.ui.rail.music = false;
    });
    expect(fixture.nativeElement.querySelector('a[href="/music"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('main.has-dock')).not.toBeNull();
  });

  it('hides the dock when dock is playing and nothing is playing', () => {
    const { fixture } = create({ music: true, encyclopedia: false }, (s) => {
      s.music.dock = 'playing';
    });
    expect(fixture.nativeElement.querySelector('ms-music-dock')).toBeNull();
    expect(fixture.nativeElement.querySelector('main.has-dock')).toBeNull();
  });
});

describe('Shell encyclopedia entry', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the encyclopedia icon only when its module is on', () => {
    const fixture = setupModules({ music: false, encyclopedia: true });
    const encyclopedia = fixture.nativeElement.querySelector('a[href="/encyclopedia"]') as HTMLAnchorElement | null;
    expect(encyclopedia?.getAttribute('aria-label')).toBe('Codex');
    expect(encyclopedia?.hasAttribute('title')).toBe(false);
  });

  it('hides the encyclopedia icon when its module is off', () => {
    const fixture = setupModules({ music: true, encyclopedia: false });
    expect(fixture.nativeElement.querySelector('a[href="/encyclopedia"]')).toBeNull();
  });


  it('hides the encyclopedia icon when rail.encyclopedia is off even if the module is on', () => {
    const { fixture } = create(ALL_MODULES, (s) => {
      s.ui.rail.encyclopedia = false;
    });
    expect(fixture.nativeElement.querySelector('a[href="/encyclopedia"]')).toBeNull();
  });
});

describe('Shell documents entry', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the documents icon right after the live table icon, whatever the modules', () => {
    const fixture = setupModules({ music: false, encyclopedia: false });
    const hrefs = railHrefs(fixture);
    expect(hrefs.indexOf('/docs')).toBe(hrefs.indexOf('/live') + 1);
    const docs = fixture.nativeElement.querySelector('a[href="/docs"]') as HTMLAnchorElement;
    expect(docs.getAttribute('aria-label')).toBe('Documents');
    expect(docs.hasAttribute('title')).toBe(false);
  });
});

describe('Shell rail order and hidden entries', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('puts Settings last in the rail, after Preview and Theme', () => {
    const fixture = create(ALL_MODULES).fixture;
    const items = [...fixture.nativeElement.querySelectorAll('nav .rail-item')] as HTMLElement[];
    expect(items[items.length - 1].getAttribute('href')).toBe('/settings');
    expect(items[items.length - 2].getAttribute('aria-label')).toMatch(/^Theme/);
  });

  it('marks Search and Preview as group starts, and Preview as the bottom group', () => {
    const fixture = create(ALL_MODULES).fixture;
    const search = fixture.nativeElement.querySelector('nav .rail-item[aria-label="Search"]') as HTMLElement;
    const preview = fixture.nativeElement.querySelector('nav .rail-item.rail-bottom') as HTMLElement;
    expect(search.classList.contains('rail-sep')).toBe(true);
    expect(preview.classList.contains('rail-sep')).toBe(true);
    expect(preview.getAttribute('aria-pressed')).not.toBeNull();
  });

  it('always shows Plot as the first rail entry, even when rail.plot is off', () => {
    const { fixture } = create(ALL_MODULES, (s) => {
      s.ui.rail.plot = false;
    });
    const hrefs = railHrefs(fixture);
    expect(hrefs[0]).toBe('/plot');
    expect(fixture.nativeElement.querySelector('a[href="/docs"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/settings"]')).not.toBeNull();
  });

  it('has no Home entry and no Home chat link in the rail', () => {
    const fixture = create(ALL_MODULES).fixture;
    expect(fixture.nativeElement.querySelector('nav a[href="/"]')).toBeNull();
    expect(railHrefs(fixture)).not.toContain('/');
  });

  it('hides Documents when rail.docs is off', () => {
    const { fixture } = create(ALL_MODULES, (s) => {
      s.ui.rail.docs = false;
    });
    expect(fixture.nativeElement.querySelector('a[href="/docs"]')).toBeNull();
  });
});

describe('Shell density, motion and start page', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    delete document.documentElement.dataset['density'];
    delete document.documentElement.dataset['motion'];
  });

  it('sets data-density and data-motion on documentElement from the settings', () => {
    create(ALL_MODULES, (s) => {
      s.ui.density = 'compact';
      s.ui.motion = 'reduced';
    });
    expect(document.documentElement.dataset['density']).toBe('compact');
    expect(document.documentElement.dataset['motion']).toBe('reduced');
  });

  it('sends the app root to the plot, so the master never lands on Home', async () => {
    const routes: Route[] = [{ path: '', pathMatch: 'full', redirectTo: 'plot' }, { path: 'plot', children: [] }];
    const { fixture, router } = create(ALL_MODULES, undefined, { routes, initialUrl: '/' });
    await fixture.whenStable();
    expect(router.url).toBe('/plot');
  });
});

describe('Shell image viewer', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('renders the image viewer once, so every page can open an image in it', () => {
    const fixture = create(ALL_MODULES).fixture;
    expect(fixture.nativeElement.querySelectorAll('cockpit-viewer')).toHaveLength(1);
  });
});

describe('Shell logo', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the Yllir logo as the first child of the rail, decorative only', () => {
    const fixture = create(ALL_MODULES).fixture;
    const rail = fixture.nativeElement.querySelector('nav.rail') as HTMLElement;
    const logo = rail.querySelector('img.rail-logo') as HTMLImageElement | null;
    expect(logo).not.toBeNull();
    expect(rail.firstElementChild).toBe(logo);
    expect(logo?.getAttribute('alt')).toBe('');
  });
});

describe('Shell window and update lines', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('offers a reload when a newer screen is ready, and the button calls reload', () => {
    const harness = create(ALL_MODULES);
    expect(harness.fixture.nativeElement.querySelector('.update-ready')).toBeNull();
    harness.live.updateReady.set(true);
    harness.fixture.detectChanges();
    const line = harness.fixture.nativeElement.querySelector('.update-ready') as HTMLElement;
    expect(line).not.toBeNull();
    expect(line.getAttribute('role')).toBe('status');
    expect(line.textContent).toContain('Yllir was updated.');
    (line.querySelector('button') as HTMLButtonElement).click();
    expect(harness.live.reload).toHaveBeenCalledTimes(1);
  });

  it('shows the waiting overlay with the other-window text, and its button calls useHere', () => {
    const harness = create(ALL_MODULES);
    harness.windowRole.role.set('waiting');
    harness.fixture.detectChanges();
    const overlay = harness.fixture.nativeElement.querySelector('.window-overlay') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby')).toBe('window-overlay-title');
    expect(overlay.querySelector('#window-overlay-title')?.textContent).toContain('Yllir is open in another window.');
    const button = overlay.querySelector('button') as HTMLButtonElement;
    expect(button.textContent).toContain('Use it here');
    button.click();
    expect(harness.windowRole.useHere).toHaveBeenCalledTimes(1);
  });

  it('shows the other-closed text when the other window was closed', () => {
    const harness = create(ALL_MODULES);
    harness.windowRole.role.set('waiting');
    harness.windowRole.waitingReason.set('other-closed');
    harness.fixture.detectChanges();
    expect(harness.fixture.nativeElement.querySelector('#window-overlay-title')?.textContent).toContain('The other window was closed.');
  });

  it('shows the other-campaign text and no button when this address serves another campaign', () => {
    const harness = create(ALL_MODULES);
    harness.live.otherCampaign.set(true);
    harness.fixture.detectChanges();
    const overlay = harness.fixture.nativeElement.querySelector('.window-overlay') as HTMLElement;
    expect(overlay.querySelector('#window-overlay-title')?.textContent).toContain('This address now belongs to another campaign');
    expect(overlay.querySelector('button')).toBeNull();
  });

  it('shows no overlay when this window is the main one', () => {
    const harness = create(ALL_MODULES);
    expect(harness.fixture.nativeElement.querySelector('.window-overlay')).toBeNull();
  });

  it('makes the page inert while the overlay shows, and not otherwise', () => {
    const harness = create(ALL_MODULES);
    const shell = harness.fixture.nativeElement.querySelector('.shell') as HTMLElement;
    expect(shell.hasAttribute('inert')).toBe(false);
    harness.windowRole.role.set('waiting');
    harness.fixture.detectChanges();
    expect(shell.hasAttribute('inert')).toBe(true);
    harness.windowRole.role.set('main');
    harness.fixture.detectChanges();
    expect(shell.hasAttribute('inert')).toBe(false);
  });

  it('shows the quiet outdated line when the running screen is older than the pinned one', () => {
    const harness = create(ALL_MODULES);
    expect(harness.fixture.nativeElement.querySelector('.screen-outdated')).toBeNull();
    harness.screenOutdated.set({ screenOutdated: true });
    harness.fixture.detectChanges();
    const line = harness.fixture.nativeElement.querySelector('.screen-outdated') as HTMLElement;
    expect(line.textContent).toContain('An older version of the screen is running');
    expect(line.querySelector('button')).toBeNull();
  });
});

describe('Shell connection notices', () => {
  const OFFLINE = 'The connection to the campaign was lost. Trying again.';
  const NOT_BACK = 'The screen did not come back.';

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  function offlineLine(fixture: ComponentFixture<Shell>): HTMLElement | null {
    return fixture.nativeElement.querySelector('.offline');
  }

  it('shows the offline line after 4 seconds, and the not-back line after 60 seconds', () => {
    const harness = create(ALL_MODULES);
    harness.live.connected.set(false);
    harness.fixture.detectChanges();
    vi.advanceTimersByTime(3999);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)).toBeNull();
    vi.advanceTimersByTime(1);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)?.textContent).toContain(OFFLINE);
    vi.advanceTimersByTime(55_999);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)?.textContent).toContain(OFFLINE);
    vi.advanceTimersByTime(1);
    harness.fixture.detectChanges();
    const line = offlineLine(harness.fixture);
    expect(line?.textContent).toContain(NOT_BACK);
    expect(line?.textContent).toContain('open Yllir again from its icon');
    expect(line?.getAttribute('role')).toBe('alert');
  });

  it('shows neither line once the connection is back', () => {
    const harness = create(ALL_MODULES);
    harness.live.connected.set(false);
    harness.fixture.detectChanges();
    vi.advanceTimersByTime(60_000);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)?.textContent).toContain(NOT_BACK);
    harness.live.connected.set(true);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)).toBeNull();
    vi.advanceTimersByTime(120_000);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)).toBeNull();
  });

  it('never shows the not-back line in a waiting window', () => {
    const harness = create(ALL_MODULES);
    harness.windowRole.role.set('waiting');
    harness.live.connected.set(false);
    harness.fixture.detectChanges();
    vi.advanceTimersByTime(60_000);
    harness.fixture.detectChanges();
    expect(offlineLine(harness.fixture)?.textContent).toContain(OFFLINE);
    expect(offlineLine(harness.fixture)?.textContent).not.toContain(NOT_BACK);
  });
});
