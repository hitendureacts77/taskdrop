import { Text as RNText, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../providers/ThemeProvider';
import { useInstallPrompt } from '../lib/serviceWorker';
import { installCardHidden, useAppBannerShown } from '../lib/installBannerState';
import { Icon } from './Icon';
import { Pressy, tx } from './primitives';
import { cardSurface } from './ui';

/**
 * "Install TaskDrop · Opens like an app, from your home screen · Install" (full app review D15, design Offline.dc.html).
 * Shown on the website only when the browser offers to install it (beforeinstallprompt), never on an Android phone
 * (the "Get the app" bar offers the Android app there) and never inside the phone apps (lib/serviceWorker.ts).
 * `side`: the narrow desktop side menu, where the button goes under the words.
 */
export function InstallCard({ side = false, style }: { side?: boolean; style?: object }) {
  const t = useTheme();
  const { canInstall, install } = useInstallPrompt();
  const narrow = useWindowDimensions().width < 640;
  const barShown = useAppBannerShown();
  // A phone never shows two install banners at once: the "Get the app" bar goes first.
  if (!canInstall || installCardHidden(narrow, barShown)) return null;
  const button = (
    <Pressy
      onPress={() => void install()}
      label="Install TaskDrop"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        height: 34,
        paddingHorizontal: 14,
        borderRadius: 999,
        backgroundColor: t.colors.btn,
      }}
    >
      <Icon name="download" size={15} color={t.colors.onBtn} strokeWidth={2} />
      <RNText style={tx('800', 13, t.colors.onBtn)}>Install</RNText>
    </Pressy>
  );
  return (
    <View testID="install-card" style={[cardSurface(t, 16), { padding: side ? 12 : 14, gap: side ? 10 : 0 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: t.colors.btn, alignItems: 'center', justifyContent: 'center' }}>
          <Svg width={22} height={22} viewBox="0 0 24 24">
            <Path d="M12 2.5S5 10 5 14.5a7 7 0 0 0 14 0C19 10 12 2.5 12 2.5z" fill={t.colors.onBtn} />
          </Svg>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <RNText style={tx('800', 14, t.colors.ink)}>Install TaskDrop</RNText>
          <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })}>Opens like an app, from your home screen</RNText>
        </View>
        {side ? null : button}
      </View>
      {side ? button : null}
    </View>
  );
}
