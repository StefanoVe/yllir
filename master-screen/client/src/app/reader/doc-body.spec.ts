import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { DocBlock } from '@shared/types';
import { DocBody } from './doc-body';

const HTML =
  '<h2 id="a">A</h2>' +
  '<p data-block-anchor="a" data-block="0">x</p>' +
  '<ul><li data-block-anchor="" data-block="1">y</li></ul>' +
  '<p><img data-block-anchor="a" data-block="2" src="/api/file?path=img%2Fm.png"></p>';

const BLOCKS: DocBlock[] = [{ kind: 'public', html: HTML }];

@Component({
  imports: [DocBody],
  template: `<ms-doc-body [blocks]="blocks()" [boardIcons]="icons()" (add)="events.push($event)" />`,
})
class Host {
  readonly blocks = signal<DocBlock[]>(BLOCKS);
  readonly icons = signal(false);
  readonly events: unknown[] = [];
}

async function settle(fixture: { detectChanges: () => void; whenStable: () => Promise<boolean> }) {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

function setup() {
  TestBed.configureTestingModule({ imports: [Host] });
  const fixture = TestBed.createComponent(Host);
  const el = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('button.board-add'));
  return { fixture, el, buttons };
}

describe('DocBody board icons', () => {
  it('renders no add buttons when boardIcons is false', async () => {
    const { fixture, el } = setup();
    await settle(fixture);
    expect(el.querySelectorAll('.board-add').length).toBe(0);
  });

  it('renders one button per addressable block, heading and image when boardIcons is true', async () => {
    const { fixture, buttons } = setup();
    fixture.componentInstance.icons.set(true);
    await settle(fixture);
    const labels = buttons().map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual([
      'Add this section to the board',
      'Add this passage to the board',
      'Add this passage to the board',
      'Add this image to the board',
    ]);
    for (const button of buttons()) {
      expect(button.getAttribute('title')).toBe(button.getAttribute('aria-label'));
      expect(button.type).toBe('button');
    }
  });

  it('emits the right payload for each button', async () => {
    const { fixture, buttons } = setup();
    fixture.componentInstance.icons.set(true);
    await settle(fixture);
    const [heading, paragraph, item, image] = buttons();
    heading.click();
    paragraph.click();
    item.click();
    image.click();
    expect(fixture.componentInstance.events).toEqual([
      { anchor: 'a' },
      { anchor: 'a', block: { n: 0 } },
      { block: { n: 1 } },
      { image: '/api/file?path=img%2Fm.png', anchor: 'a', block: { n: 2 } },
    ]);
  });

  it('does not duplicate buttons when the blocks are rendered again', async () => {
    const { fixture, buttons } = setup();
    fixture.componentInstance.icons.set(true);
    await settle(fixture);
    fixture.componentInstance.blocks.set([{ kind: 'public', html: HTML }]);
    await settle(fixture);
    fixture.componentInstance.icons.set(true);
    await settle(fixture);
    expect(buttons().length).toBe(4);
  });
});
