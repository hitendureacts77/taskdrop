/**
 * The desktop website's way to the Android app (design D17): a QR card at the
 * bottom of the side menu and a "Get the app" button on Home that opens a
 * bigger code. Web only: the real components are in AppQr.web.tsx.
 */
export function SideNavAppCard() {
  return null;
}

export function GetAppButton() {
  return null;
}

export function AppQrPopover(_props: {
  open: boolean;
  onClose: () => void;
  place: { left?: number; right?: number; top?: number; bottom?: number };
}) {
  return null;
}
