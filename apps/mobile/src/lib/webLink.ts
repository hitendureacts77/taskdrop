/**
 * Navigation items as real links on the website (full app review D7). react-native-web draws a Pressable with an
 * `href` as an `<a>`, so open in new tab, middle click and "copy link address" work; a plain click or Enter stays
 * inside the app. Pure, tested in Node (webLink.test.ts). On the phones there is no `document` and nothing changes.
 */
export type LinkPressEvent = {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  button?: number;
  preventDefault?: () => void;
};

export type LinkProps = { href?: string; onPress: (event?: unknown) => void };

/** True for a click the browser should keep: a new tab or window (Ctrl, Cmd, Shift, a button other than the main one). */
export function opensElsewhere(event: LinkPressEvent | undefined): boolean {
  return Boolean(event && (event.metaKey || event.ctrlKey || event.shiftKey || (event.button ?? 0) > 0));
}

/**
 * Spread onto a Pressable: `{...linkTo(path, () => go(screen))}`. `path` is the screen's address
 * (navigation/webAddress.ts pathForEntry); null for a screen with none, which stays a plain button.
 */
export function linkTo(path: string | null | undefined, onPress: () => void): LinkProps {
  if (!path || typeof document === 'undefined') return { onPress: () => onPress() };
  return {
    href: path,
    onPress: (event?: unknown) => {
      const e = event as LinkPressEvent | undefined;
      if (opensElsewhere(e)) return;
      // The browser would load the address as a new page; the app moves there itself.
      e?.preventDefault?.();
      onPress();
    },
  };
}
