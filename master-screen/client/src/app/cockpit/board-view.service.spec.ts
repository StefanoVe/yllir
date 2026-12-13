import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { BoardViewService } from './board-view.service';

function setup() {
  TestBed.configureTestingModule({});
  return TestBed.inject(BoardViewService);
}

describe('BoardViewService', () => {
  it('starts with the centre at the origin and no pending focus', () => {
    const service = setup();
    expect(service.center()).toEqual({ x: 0, y: 0 });
    expect(service.pendingFocus()).toBeNull();
  });

  it('setCenter rounds x and y to integers', () => {
    const service = setup();
    service.setCenter({ x: 10.6, y: -3.2 });
    expect(service.center()).toEqual({ x: 11, y: -3 });
  });

  it('focusLater then takePendingFocus returns the id once, then null', () => {
    const service = setup();
    service.focusLater('card-1');
    expect(service.pendingFocus()).toBe('card-1');
    expect(service.takePendingFocus()).toBe('card-1');
    expect(service.takePendingFocus()).toBeNull();
    expect(service.pendingFocus()).toBeNull();
  });
});
