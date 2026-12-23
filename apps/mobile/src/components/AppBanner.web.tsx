import { useEffect, useState } from 'react';
import { Pressable, Text as RNText, View, useWindowDimensions } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import {
  BANNER_SCROLL_PX,
  GET_PATH,
  apkBuild,
  bannerKind,
  bannerWaits,
  countVisit,
  browserInfo,
  readBannerDismissedAt,
  type BannerKind,
  shouldShowBanner,
  writeBannerDismissedAt,
} from '../lib/appDownload';
import { goTo } from '../lib/appPrompt';
import { setAppBannerShown } from '../lib/installBannerState';
import { linkTo } from '../lib/webLink';
import { AppQrPopover } from './AppQr';
import { Icon } from './Icon';
import { Drop } from './Ripples';
import { tx } from './primitives';

/**
 * A slim bar across the very top of every page of the website: the app icon,
 * one line of why, a "Get app" pill and a close that hides it for 7 days.
 * On an Android phone the pill goes to /get; on a desktop it opens the QR code
 * to scan with the phone. Never on an iPhone or iPad, and not on the download
 * page itself. On a phone's first visit it waits for the first scroll.
 */
export function AppBanner() {
  const t = useTheme();
  const [kind, setKind] = useState<BannerKind | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const narrow = useWindowDimensions().width < 640;

  useEffect(() => {
    const { ua, touch } = browserInfo();
    const k = bannerKind(ua, touch, window.location.pathname);
    if (!k || !shouldShowBanner(Date.now(), readBannerDismissedAt())) return;
    let alive = true;
    // Only when there is an app to get.
    const show = () => void apkBuild().then((b) => { if (alive && b) setKind(k); });
    if (!bannerWaits(window.innerWidth, countVisit())) {
      show();
      return () => { alive = false; };
    }
    // A phone's first visit: after the first scroll down. Screens scroll inside their own boxes, hence `capture`.
    const onScroll = (e: Event) => {
      const box = e.target instanceof Element ? e.target.scrollTop : window.scrollY;
      if (box <= BANNER_SCROLL_PX) return;
      document.removeEventListener('scroll', onScroll, true);
      show();
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      alive = false;
      document.removeEventListener('scroll', onScroll, true);
    };
  }, []);

  useEffect(() => {
    setAppBannerShown(kind !== null);
    return () => setAppBannerShown(false);
  }, [kind]);

  if (!kind) return null;
  const desktop = kind === 'desktop';
  return (
    <>
      <View
        accessibilityRole="banner"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 10,
          paddingLeft: 14,
          paddingRight: 8,
          backgroundColor: t.colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: t.colors.line,
        }}
      >
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            backgroundColor: t.colors.heroMid,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Drop size={26} fill="#FFFFFF" tick={t.colors.heroMid} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>
            {narrow ? 'Get the Android app' : desktop ? 'Get the TaskDrop Android app' : 'TaskDrop for Android'}
          </RNText>
          <RNText style={tx('400', 12, t.colors.muted)} numberOfLines={1}>
            {desktop && !narrow
              ? 'Free · scan the code with your Android phone · alerts the second someone replies'
              : 'Free · alerts the second someone replies'}
          </RNText>
        </View>
        <Pressable
          // A phone goes to the download page (a real link); a desktop opens the QR code here.
          {...linkTo(desktop ? null : GET_PATH, () => (desktop ? setQrOpen(true) : goTo(GET_PATH)))}
          accessibilityRole="link"
          accessibilityLabel="Get the TaskDrop Android app"
          style={({ pressed }) => ({
            backgroundColor: t.colors.btn,
            paddingVertical: 8,
            paddingHorizontal: 14,
            borderRadius: 999,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <RNText style={tx('800', 13, t.colors.onBtn)}>Get app</RNText>
        </Pressable>
        <Pressable
          onPress={() => {
            writeBannerDismissedAt(Date.now());
            setKind(null);
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="close" size={16} color={t.colors.muted} strokeWidth={2.4} />
        </Pressable>
      </View>
      {desktop ? <AppQrPopover open={qrOpen} onClose={() => setQrOpen(false)} place={{ right: 16, top: 64 }} /> : null}
    </>
  );
}
