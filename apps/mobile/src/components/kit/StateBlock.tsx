import { View, Text as RNText, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { desktopButtonBox, hoverLighten, Pressy, tx } from '../primitives';
import { useLayout } from '../../lib/layout';
import { ApiError } from '../../lib/errors';
import { Shimmer } from './Shimmer';

/**
 * The one block every list uses for error, empty and loading (review B18): an icon, one plain sentence, one main
 * action and an optional second link. An error never shows the raw failure: the words come from lib/errors
 * (an ApiError's safe message), or the plain default. An empty list is not an error: a failed load must use kind="error", so a
 * person with twenty tasks is never told they have none.
 */
export function StateBlock({
  kind,
  title,
  body,
  error,
  icon,
  actionLabel,
  onAction,
  linkLabel,
  onLink,
  style,
}: {
  kind: 'error' | 'empty' | 'loading';
  title?: string;
  body?: string;
  /** The caught failure; its safe message (lib/errors) is the sentence when no `body` is given. */
  error?: unknown;
  icon?: IconName;
  actionLabel?: string;
  onAction?: () => void;
  linkLabel?: string;
  onLink?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  if (kind === 'loading') {
    return (
      <View style={[{ paddingVertical: 12 }, style]} accessibilityLiveRegion="polite" accessibilityLabel={title ?? 'Loading'} testID="state-loading">
        {[0, 1, 2].map((i) => (
          <Shimmer key={i} height={96} style={{ marginTop: i === 0 ? 0 : 12 }} />
        ))}
      </View>
    );
  }
  const isError = kind === 'error';
  const sentence = body ?? (isError ? (error instanceof ApiError && error.message ? error.message : 'Check your connection and try again.') : undefined);
  return (
    <View style={[{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 20 }, style]} testID={isError ? 'state-error' : 'state-empty'}>
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isError ? t.colors.signalSoft : t.colors.accentSoft,
        }}
      >
        <Icon name={icon ?? (isError ? 'refresh' : 'compass')} size={24} color={isError ? t.colors.signalDeep : t.colors.accentDeep} strokeWidth={1.9} />
      </View>
      <RNText accessibilityRole="header" style={tx(desktop ? '700' : '800', desktop ? 18 : 20, t.colors.ink, { marginTop: 14, textAlign: 'center', letterSpacing: -0.3 })}>
        {title ?? (isError ? 'Couldn’t load this' : 'Nothing here yet')}
      </RNText>
      {sentence ? (
        <RNText style={tx('400', desktop ? 15 : 14, t.colors.muted, { marginTop: 6, lineHeight: desktop ? 22 : 20, textAlign: 'center', maxWidth: desktop ? 400 : 320 })}>{sentence}</RNText>
      ) : null}
      {actionLabel && onAction ? (
        <Pressy
          onPress={onAction}
          label={actionLabel}
          style={[
            { marginTop: 18, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 12, paddingHorizontal: 22 },
            desktop ? [desktopButtonBox('md'), { justifyContent: 'center' }] : null,
          ]}
          hoverStyle={desktop ? hoverLighten : undefined}
        >
          <RNText style={tx('700', 14, t.colors.onBtn)}>{actionLabel}</RNText>
        </Pressy>
      ) : null}
      {linkLabel && onLink ? (
        <Pressy onPress={onLink} label={linkLabel} style={{ marginTop: 6, paddingVertical: 10, paddingHorizontal: 12 }}>
          <RNText style={tx('600', 14, t.colors.accentDeep)}>{linkLabel}</RNText>
        </Pressy>
      ) : null}
    </View>
  );
}
