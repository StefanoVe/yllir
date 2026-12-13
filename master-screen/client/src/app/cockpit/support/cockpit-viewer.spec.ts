import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectorService } from '../../projector/projector.service';
import { CockpitViewer } from './cockpit-viewer';
import { ViewerService } from './viewer.service';

const flush = async (fixture: ComponentFixture<CockpitViewer>) => {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
};

describe('CockpitViewer project button', () => {
  let fixture: ComponentFixture<CockpitViewer>;
  let viewer: ViewerService;
  let projector: { check: ReturnType<typeof vi.fn>; project: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    projector = { check: vi.fn(async () => true), project: vi.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [CockpitViewer],
      providers: [provideZonelessChangeDetection(), { provide: ProjectorService, useValue: projector }],
    });
    fixture = TestBed.createComponent(CockpitViewer);
    viewer = TestBed.inject(ViewerService);
  });

  afterEach(() => {
    viewer.closeImage();
    fixture.destroy();
  });

  const projectButton = () => fixture.nativeElement.querySelector('ui-icon[name="projector"]');

  it('shows no project button and never asks the projector for a master card image', async () => {
    viewer.openImage('/api/asset?path=secret.png', null, { master: true });
    await flush(fixture);

    expect(projector.check).not.toHaveBeenCalled();
    expect(fixture.componentInstance.projectable()).toBe(false);
    expect(projectButton()).toBeNull();
  });

  it('keeps today behavior for a non-master image: asks the projector and shows the button', async () => {
    viewer.openImage('/api/asset?path=map.png', null, {});
    await flush(fixture);

    expect(projector.check).toHaveBeenCalledWith('/api/asset?path=map.png');
    expect(fixture.componentInstance.projectable()).toBe(true);
    expect(projectButton()).not.toBeNull();
  });
});
