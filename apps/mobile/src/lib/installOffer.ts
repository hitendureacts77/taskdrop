/**
 * Who is offered "Install TaskDrop" on the website (full app review D15). Pure, no React, unit tested.
 *
 * Only when the browser itself says the site can be installed (it fired `beforeinstallprompt`), and never on an
 * Android phone: there the "Get the app" bar (AppBanner) offers the real Android app instead. Not once it is
 * installed, nor inside the installed app (display-mode standalone).
 */
export function showInstallOffer(input: { promptReady: boolean; androidWeb: boolean; standalone: boolean }): boolean {
  return input.promptReady && !input.androidWeb && !input.standalone;
}
