import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { I18n } from '../i18n';
import { SearchHitRow } from './search-hit';
import type { SearchEntry } from './search-query';

const typo: SearchEntry = {
  path: 'characters/vell.md',
  title: 'Vell',
  masterOnly: false,
  snippet: 'The Duke of Vell.',
  group: 'hit',
  similarTo: 'Vell',
};

const exact: SearchEntry = { ...typo, similarTo: undefined };

function render(entry: SearchEntry) {
  const fixture = TestBed.createComponent(SearchHitRow);
  fixture.componentRef.setInput('entry', entry);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('SearchHitRow similar-match label', () => {
  it('shows the similar-to label with the word for a typo match', () => {
    TestBed.configureTestingModule({ imports: [SearchHitRow] });
    const el = render(typo);
    const label = el.querySelector('.row-similar');
    expect(label).not.toBeNull();
    const expected = TestBed.inject(I18n).t('search.similarTo', { word: 'Vell' });
    expect(label?.textContent?.trim()).toBe(expected);
    expect(expected).toContain('Vell');
    expect(label?.getAttribute('title')).toBe(expected);
    expect(label?.querySelector('lucide-angular')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders no similar-to label for an exact or prefix match', () => {
    TestBed.configureTestingModule({ imports: [SearchHitRow] });
    const el = render(exact);
    expect(el.querySelector('.row-similar')).toBeNull();
    expect(el.textContent).not.toContain('similar to');
    expect(el.querySelector('.row-path')?.textContent).toContain('characters/vell.md');
  });
});
