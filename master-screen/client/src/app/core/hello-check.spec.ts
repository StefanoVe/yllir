import { afterEach, describe, expect, it } from 'vitest';
import { helloAction, isTyping } from './hello-check';

describe('helloAction', () => {
  const boot = { screenVersion: '1.2.3', campaignSlug: 'camp' };

  it('does nothing for the same identity', () => {
    expect(helloAction(boot, { ...boot }, false)).toBe('none');
  });

  it('reloads on another version when the master is not typing', () => {
    expect(helloAction(boot, { screenVersion: '1.2.4', campaignSlug: 'camp' }, false)).toBe('reload');
  });

  it('offers a reload on another version when the master is typing', () => {
    expect(helloAction(boot, { screenVersion: '1.2.4', campaignSlug: 'camp' }, true)).toBe('offer-reload');
  });

  it('reports another campaign, even when the version differs too', () => {
    expect(helloAction(boot, { screenVersion: '9.9.9', campaignSlug: 'other' }, false)).toBe('other-campaign');
    expect(helloAction(boot, { screenVersion: '1.2.3', campaignSlug: 'other' }, true)).toBe('other-campaign');
  });

  it('ignores an empty slug on one side when the version is the same', () => {
    expect(helloAction(boot, { screenVersion: '1.2.3', campaignSlug: '' }, false)).toBe('none');
    expect(helloAction({ screenVersion: '1.2.3', campaignSlug: '' }, { ...boot }, false)).toBe('none');
  });

  it('ignores an unknown version', () => {
    expect(helloAction(boot, { screenVersion: 'unknown', campaignSlug: 'camp' }, false)).toBe('none');
    expect(helloAction({ screenVersion: 'unknown', campaignSlug: 'camp' }, boot, false)).toBe('none');
  });
});

describe('isTyping', () => {
  const made: HTMLElement[] = [];

  function add<T extends HTMLElement>(el: T): T {
    document.body.appendChild(el);
    made.push(el);
    return el;
  }

  afterEach(() => {
    made.splice(0).forEach((el) => el.remove());
  });

  it('is true for a focused textarea holding text', () => {
    const textarea = add(document.createElement('textarea'));
    textarea.value = 'hello';
    textarea.focus();
    expect(isTyping()).toBe(true);
  });

  it('is false for a focused empty textarea', () => {
    const textarea = add(document.createElement('textarea'));
    textarea.focus();
    expect(isTyping()).toBe(false);
  });

  it('is false for a focused button', () => {
    const button = add(document.createElement('button'));
    button.focus();
    expect(isTyping()).toBe(false);
  });

  it('is true for a focused contenteditable element with text', () => {
    const div = add(document.createElement('div'));
    div.setAttribute('contenteditable', 'true');
    div.setAttribute('tabindex', '0');
    div.textContent = 'draft';
    div.focus();
    expect(isTyping()).toBe(true);
  });
});
