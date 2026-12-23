import React from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';
import { useShowMore } from '../lib/useShowMore';
import { useLayout } from '../lib/layout';

export { useShowMore };

/**
 * The one "Show more" for long lists (task 1.29): an outlined button, full width on a phone and
 * in the middle at its own width on desktop (rule 2: no page-wide buttons), "Show N more · M left", and a small
 * "Showing X of Y" line under it. Each tap reveals `step` more. Uses the side's accent (jade on Hire, royal blue on
 * Earn) through the theme.
 */
export function ShowMore({
  shown,
  total,
  step,
  onMore,
  onLess,
  label,
  style,
}: {
  shown: number;
  total: number;
  step: number;
  onMore: () => void;
  /** Pass it once anything is expanded: adds "Show less", which collapses back to the first few. */
  onLess?: () => void;
  /** Overrides "Show N more", e.g. "Show more templates". */
  label?: string;
  style?: React.ComponentProps<typeof View>['style'];
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const width = desktop ? ({ alignSelf: 'center', minWidth: 260, paddingHorizontal: 28 } as const) : null;
  const left = Math.max(0, total - shown);
  if (left === 0 && !onLess) return null;
  const words = label ?? (step >= left && step > 1 ? `Show ${left} more` : `Show ${step} more`);
  return (
    <View style={[{ marginTop: 12 }, style]}>
      {left > 0 ? (
      <Pressable
        onPress={onMore}
        accessibilityRole="button"
        accessibilityLabel={`${words}, ${left} left`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingVertical: 14,
          ...width,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={tx('700', 13.5, t.colors.accentDeep)}>{`${words} · ${left} left`}</RNText>
        <View style={{ transform: [{ rotate: '90deg' }] }}>
          <Icon name="chevronRight" size={14} color={t.colors.accentDeep} strokeWidth={2.2} />
        </View>
      </Pressable>
      ) : null}
      {onLess ? (
        <Pressable
          onPress={onLess}
          accessibilityRole="button"
          accessibilityLabel="Show less"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: left > 0 ? 10 : 14,
            ...width,
            marginTop: left > 0 ? 4 : 0,
            borderRadius: 999,
            ...(left > 0 ? {} : { borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface }),
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <RNText style={tx('700', 13.5, t.colors.accentDeep)}>Show less</RNText>
          <View style={{ transform: [{ rotate: '-90deg' }] }}>
            <Icon name="chevronRight" size={14} color={t.colors.accentDeep} strokeWidth={2.2} />
          </View>
        </Pressable>
      ) : null}
      <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>{`Showing ${shown} of ${total}`}</RNText>
    </View>
  );
}
