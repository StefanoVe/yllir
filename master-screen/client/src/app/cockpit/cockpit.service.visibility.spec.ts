import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from './cockpit.service';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  emit(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

function session(id: string, title: string): CockpitSessionView {
  return {
    id,
    title,
    history: [],
    messages: [],
    turns: [],
    state: { position: { location: '', moment: '', summary: '' }, party: [], board: { modules: [], frames: [], links: [], highlightId: null }, ledger: [], combat: null },
  } as unknown as CockpitSessionView;
}

function installServer() {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/cockpit/sessions/s1') {
        return Promise.resolve(new Response(JSON.stringify(session('s1', 'Session one')), { headers: { 'content-type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
    }),
  );
}

describe('CockpitService visibility', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.stubGlobal('EventSource', FakeEventSource);
    installServer();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('closes the session stream when the tab becomes hidden, and keeps the session', async () => {
    const service = TestBed.inject(CockpitService);
    await service.select('s1');
    const source = FakeEventSource.instances[0];

    setVisibility('hidden');

    expect(source.closed).toBe(true);
    expect(service.session()?.id).toBe('s1');
  });

  it('reopens the same session stream when visible again, and the snapshot resyncs it', async () => {
    const service = TestBed.inject(CockpitService);
    await service.select('s1');
    setVisibility('hidden');

    setVisibility('visible');

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toBe('/api/cockpit/sessions/s1/events');
    FakeEventSource.instances[1].emit({ type: 'snapshot', session: session('s1', 'Fresh') });
    expect(service.session()?.title).toBe('Fresh');
  });

  it('does not open a stream on becoming visible when no session is attached', () => {
    TestBed.inject(CockpitService);
    setVisibility('hidden');
    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('does not reopen after detach', async () => {
    const service = TestBed.inject(CockpitService);
    await service.select('s1');
    service.destroy();
    setVisibility('hidden');
    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
