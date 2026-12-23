import { useEffect, useState } from 'react';
import { Modal, Pressable, Text as RNText, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { GET_PATH, apkBuild, browserInfo, isAppleMobile } from '../lib/appDownload';
import { Icon } from './Icon';
import { lazyPart } from './lazyPart';
import { tx } from './primitives';
import { afterDraw } from '../lib/afterDraw';

/** The code's own file (it carries the QR library, about 19 KB) is fetched after the first screen is drawn; until then a blank white tile of the same size shows. */
function QrTile({ size }: { size: number }) {
  return <View style={{ width: size, height: size, borderRadius: 10, backgroundColor: '#FFFFFF' }} />;
}
const QrCode = lazyPart(() => import('./QrCode').then((m) => m.QrCode), QrTile);

/** The address the code opens: this site's own /get page (so a preview deploy points at itself). */
function getUrl(): { url: string; shown: string } {
  const { origin, host } = window.location;
  return { url: `${origin}${GET_PATH}`, shown: `${host}${GET_PATH}` };
}

/** Nothing to offer: an Apple device (the app is Android-only for now), or no Android app to download yet. */
function useNoApp(): boolean {
  const { ua, touch } = browserInfo();
  const apple = isAppleMobile(ua, touch);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (apple) return;
    let alive = true;
    void apkBuild().then((b) => {
      if (alive) setReady(b !== null);
    });
    return () => {
      alive = false;
    };
  }, [apple]);
  return apple || !ready;
}

/**
 * The bottom of the desktop side menu (D31 web boards): a quiet "Get the Android app" button that opens the same
 * code as Home's button, in a popover beside the menu.
 */
export function SideNavAppCard() {
  const t = useTheme();
  const noApp = useNoApp();
  const [open, setOpen] = useState(false);
  if (noApp) return null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Get the Android app"
        style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
          height: 40,
          borderRadius: 12,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: hovered || pressed ? t.colors.surface2 : t.colors.surface,
        })}
      >
        <Icon name="smartphone" size={16} color={t.colors.ink} strokeWidth={2} />
        <RNText style={tx('700', 13.5, t.colors.ink)}>Get the Android app</RNText>
      </Pressable>
      <AppQrPopover open={open} onClose={() => setOpen(false)} place={{ left: 24, bottom: 72 }} />
    </>
  );
}

/** A "Get the app" pill for the top right of Home; opens a popover with a larger code. */
export function GetAppButton() {
  const t = useTheme();
  const noApp = useNoApp();
  const [open, setOpen] = useState(false);
  if (noApp) return null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Get the app"
        style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
          height: 40,
          borderRadius: 999,
          paddingHorizontal: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          borderWidth: 1,
          borderColor: t.colors.accentBorder,
          backgroundColor: hovered || pressed ? t.colors.accentBorder : t.colors.accentSoft,
        })}
      >
        <Icon name="smartphone" size={16} color={t.colors.accentDeep} strokeWidth={2.2} />
        <RNText style={tx('800', 14, t.colors.accentDeep)}>Get the app</RNText>
      </Pressable>
      <AppQrPopover open={open} onClose={() => setOpen(false)} place={{ right: 40, top: 72 }} />
    </>
  );
}

/** The larger code, in a card over a dimmed page; `place` puts the card next to the button that opened it. */
export function AppQrPopover({
  open,
  onClose,
  place,
}: {
  open: boolean;
  onClose: () => void;
  place: { left?: number; right?: number; top?: number; bottom?: number };
}) {
  const t = useTheme();
  const { url, shown } = getUrl();
  // The popover is always mounted: have the code ready before anyone opens it.
  useEffect(() => afterDraw(() => QrCode.preload()), []);
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(8,10,12,0.25)' }}>
        {/* The dimmed page closes it; the card sits beside this button, not inside it. */}
        <Pressable
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={{
            position: 'absolute',
            ...place,
            width: 300,
            padding: 20,
            borderRadius: 22,
            backgroundColor: t.colors.surface,
            borderWidth: 1,
            borderColor: t.colors.line,
            shadowColor: '#000',
            shadowOpacity: 0.3,
            shadowRadius: 40,
            shadowOffset: { width: 0, height: 20 },
            elevation: 12,
          }}
        >
          <RNText accessibilityRole="header" style={tx('800', 17, t.colors.ink)}>
            Get TaskDrop on your phone
          </RNText>
          <RNText style={tx('400', 13, t.colors.muted, { lineHeight: 19, marginTop: 4 })}>
            Point your Android phone's camera at the code. It opens {shown}.
          </RNText>
          <View style={{ alignItems: 'center', marginTop: 14 }}>
            <QrCode value={url} size={150} label="QR code for the TaskDrop Android app" />
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', marginTop: 12 })}>
            On an iPhone, use the website
          </RNText>
        </View>
      </View>
    </Modal>
  );
}
