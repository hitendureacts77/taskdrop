import { forwardRef, useEffect, useState } from 'react';
import { View, Text as RNText, type ViewInstance } from 'react-native';
import { cardSurface } from './ui';
import { Icon } from './Icon';
import { PrimaryButton } from './kit';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { listPromotions } from '../data/api';
import { reportError } from '../lib/errors';

/**
 * "Promote my task" on a customer's own open task page (owner, 5 Dec 2026): the one place that starts a
 * promotion for this task. If the task is already promoted it says so and opens the results instead. The
 * Promotions page opens the task with `focus: 'promote'`, which scrolls here and sets `highlight`.
 */
export const PromoteMyTaskCard = forwardRef<ViewInstance, { taskId: string; highlight?: boolean }>(function PromoteMyTaskCard(
  { taskId, highlight },
  ref,
) {
  const t = useTheme();
  const { go } = useNav();
  // The latest promotion that is live or waiting for payment; null = none (or not read yet).
  const [live, setLive] = useState<'active' | 'pending' | null>(null);
  useEffect(() => {
    let alive = true;
    listPromotions()
      .then((rows) => {
        if (!alive) return;
        const mine = rows.filter((p) => p.task_id === taskId && (p.status === 'active' || p.status === 'pending'));
        setLive(mine.some((p) => p.status === 'active') ? 'active' : mine.length ? 'pending' : null);
      })
      .catch((e) => reportError(e, 'promote-card'));
    return () => {
      alive = false;
    };
  }, [taskId]);

  const promoted = live === 'active';
  return (
    <View
      ref={ref}
      style={{
        ...cardSurface(t, 18),
        padding: 15,
        marginTop: 12,
        ...(highlight ? { borderColor: t.colors.accent, borderWidth: 2, backgroundColor: t.colors.accentSoft } : null),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="trending" size={16} color={t.colors.accentDeep} />
        <RNText style={tx('800', 15, t.colors.ink, { flex: 1 })}>Promote my task</RNText>
        {promoted ? (
          <View style={{ backgroundColor: t.colors.accentSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 }}>
            <RNText style={tx('800', 10, t.colors.accentDeep, { letterSpacing: 1.1 })}>PROMOTED</RNText>
          </View>
        ) : null}
      </View>
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 19 })}>
        {promoted
          ? 'You have promoted this task. See how many workers it reached.'
          : live === 'pending'
            ? 'A promotion for this task is waiting for payment.'
            : 'Pay to show this task to more workers near you. You choose the budget and how long it runs.'}
      </RNText>
      <View style={{ flexDirection: 'row', marginTop: 12 }}>
        <PrimaryButton
          label={promoted ? 'See results' : live === 'pending' ? 'Finish payment' : 'Promote my task'}
          tone={promoted ? 'quiet' : 'accent'}
          onPress={() => go('promote', promoted ? { taskId, results: true } : { taskId })}
        />
      </View>
    </View>
  );
});
