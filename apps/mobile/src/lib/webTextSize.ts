/**
 * Web only: stop the phone browser from enlarging our text on its own.
 *
 * Chrome on Android grows every font by its "Text scaling" setting (and its text autosizer), but not icons,
 * boxes or spacing, so the web app looked zoomed in next to the Android app. Pinning text-size-adjust to
 * 100% makes the browser draw text at the sizes the screens ask for, the same as the app. Pinch-zoom still works.
 */
export function pinWebTextSize(): void {
  if (typeof document === 'undefined' || document.getElementById('td-text-size')) return;
  const style = document.createElement('style');
  style.id = 'td-text-size';
  style.textContent = 'html,body{-webkit-text-size-adjust:100%;-moz-text-size-adjust:100%;text-size-adjust:100%}';
  document.head.appendChild(style);
}
