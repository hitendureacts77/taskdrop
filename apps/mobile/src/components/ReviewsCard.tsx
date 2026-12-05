import React from 'react';
import { Text as RNText, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { cardSurface } from './ui';
import { tx } from './primitives';
import { ShowMore, useShowMore } from './ShowMore';

/**
 * Reviews clubbed in one bordered card (task 1.30 B): a header row, thin dividers between rows, the three newest
 * first, and the shared "Show N more" button for the rest. The caller builds each row's inside; this owns the box.
 * The header carries the title only, so the rating and review count live once, in the profile header above.
 */
export function ReviewsCard({
  title,
  rows,
  children,
  style,
}: {
  title: string;
  /** One node per review, newest first. */
  rows: React.ReactNode[];
  /** Shown instead of the rows (loading shimmer, empty line). */
  children?: React.ReactNode;
  style?: React.ComponentProps<typeof View>['style'];
}) {
  const t = useTheme();
  const { count, more } = useShowMore(3, 5);
  const shown = Math.min(count, rows.length);
  return (
    <View style={[{ ...cardSurface(t, 18), overflow: 'hidden' }, style]}>
      <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12 }}>
        <RNText style={tx('800', 15, t.colors.ink)} accessibilityRole="header">
          {title}
        </RNText>
      </View>
      {children}
      {rows.slice(0, shown).map((row, i) => (
        <View
          key={i}
          style={{ paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: t.colors.line }}
        >
          {row}
        </View>
      ))}
      {rows.length > shown ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 14, borderTopWidth: 1, borderTopColor: t.colors.line }}>
          <ShowMore shown={shown} total={rows.length} step={5} onMore={more} />
        </View>
      ) : null}
    </View>
  );
}
