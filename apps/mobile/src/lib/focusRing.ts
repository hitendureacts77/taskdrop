/**
 * The website's keyboard focus ring (full app review D8). Pure, tested in Node (focusRing.test.ts).
 *
 * - Buttons, links, tabs and other controls: a ring when the keyboard moved the focus (:focus-visible), with a thin
 *   halo of the page colour under it so it also shows on the jade and blue bands.
 * - Text fields: a mouse or finger gets the field's own lit edge only (no second box inside a bordered field);
 *   someone moving with Tab (`html[data-kbd]`) also gets the ring, because many search boxes have no edge of their own.
 *
 * `root` raises the weight of a side's (Hire or Earn) rules over the app-wide ones, whatever order they were added in.
 */
export const KEYBOARD_ATTR = 'data-kbd';

const FIELDS = 'input, textarea, select, [contenteditable]';

export function focusRingCss(accent: string, halo: string, root = 'html'): string {
  return `
${root} :is(${FIELDS}):focus { outline: none; border-color: ${accent} !important; }
${root} [data-ring]:has(input:focus, textarea:focus) { box-shadow: inset 0 0 0 1.5px ${accent}; }
${root} :focus-visible:not(${FIELDS}) { outline: 2.5px solid ${accent} !important; outline-offset: 2px !important; box-shadow: 0 0 0 2px ${halo}; }
${root}[${KEYBOARD_ATTR}] :is(${FIELDS}):focus { outline: 2.5px solid ${accent} !important; outline-offset: 2px !important; }
${root} #td-main:focus { outline: none !important; box-shadow: none; }
`;
}

/**
 * Marks the page while the person is moving with Tab; a click or a tap takes the mark off. Returns the undo.
 * It also makes Enter press a link that is not a real `<a>`: react-native-web leaves a `role="link"` box to the
 * browser, which only presses `<a href>` (full app review D7). Real links (lib/webLink) are left alone.
 */
export function watchKeyboard(doc: Document): () => void {
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Tab') doc.documentElement.setAttribute(KEYBOARD_ATTR, '');
    if (e.key === 'Enter' && !e.repeat) {
      const el = e.target as HTMLElement | null;
      if (el?.matches?.('[role="link"]:not(a[href])')) el.click();
    }
  };
  const pointer = () => doc.documentElement.removeAttribute(KEYBOARD_ATTR);
  doc.addEventListener('keydown', key, true);
  doc.addEventListener('pointerdown', pointer, true);
  return () => {
    doc.removeEventListener('keydown', key, true);
    doc.removeEventListener('pointerdown', pointer, true);
  };
}
