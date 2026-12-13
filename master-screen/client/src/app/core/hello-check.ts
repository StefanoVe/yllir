/** The identity the server reports on a `hello` event: the running screen version and the campaign it serves. */
export interface BootIdentity {
  screenVersion: string;
  campaignSlug: string;
}

export type HelloAction = 'none' | 'reload' | 'offer-reload' | 'other-campaign';

const TEXT_INPUT_TYPES = ['text', 'search', 'email', 'url', 'number'];

/** What to do on a hello frame, given the identity seen at the first hello and whether the master is typing. */
export function helloAction(boot: BootIdentity, hello: BootIdentity, typing: boolean): HelloAction {
  if (boot.campaignSlug && hello.campaignSlug && boot.campaignSlug !== hello.campaignSlug) return 'other-campaign';
  const a = boot.screenVersion;
  const b = hello.screenVersion;
  if (a && b && a !== 'unknown' && b !== 'unknown' && a !== b) return typing ? 'offer-reload' : 'reload';
  return 'none';
}

/** True when the focused element is an input, textarea or contenteditable element holding text. */
export function isTyping(doc: Document = document): boolean {
  const el = doc.activeElement;
  if (!el) return false;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.includes(type) && el.value.trim() !== '';
  }
  if (el instanceof HTMLTextAreaElement) return el.value.trim() !== '';
  const editableAttr = el.getAttribute('contenteditable');
  const editable = (el as HTMLElement).isContentEditable === true || editableAttr === 'true' || editableAttr === '';
  return editable && (el.textContent ?? '').trim() !== '';
}
