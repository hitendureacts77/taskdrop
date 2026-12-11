import { View, Text as RNText, Pressable } from 'react-native';
import { cardSurface } from '../../components/ui';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { Icon, type IconName } from '../../components/Icon';
import { formatDeadline } from '../../components/DateTimeSheet';
import { rupees } from '../../components/kit';
import { HitArea, tx } from '../../components/primitives';
import { TaskDescription } from '../../components/TaskDescription';
import { FEES } from '@taskdrop/rules';
import { optionsSummary } from '../../components/PosterOptionsStep';
import { HUNT_WINDOWS } from '../../lib/hunt';
import { crewShareMinor } from '../../lib/posterOptions';
import { NOT_ALLOWED_LINE } from '../../legal/disputePolicy';
import { postPoints } from '../../lib/consequences';
import { linkTo } from '../../lib/webLink';
import { type Phase } from './constants';
import { Pledge } from './Pledge';
import type { CtxG } from './useAiPostChrome';

export function renderReviewStep(s: CtxG) {
  const { t, go, title, description, category, media, whenKey, split, mode, remote, opts, reopen, openEnded, due, topUpPct, price, priceWords, fees, feeMinor, crewSize, whenLabel, whereLabel, hireLabel, heading, aiBadge, hunt } = s;
  const row = (icon: IconName, head: string, value: string, target: Phase) => (
    <View key={head} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
      <View style={{ width: 34, height: 34, borderRadius: 12, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={16} color={t.colors.accentDeep} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('500', 12, t.colors.muted)}>{head}</RNText>
        <RNText style={tx('700', 14, t.colors.ink, { marginTop: 2 })} numberOfLines={2}>
          {value}
        </RNText>
      </View>
      <Pressable onPress={() => reopen(target)} hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }} accessibilityRole="button" accessibilityLabel={`Edit ${head}`}>
        {/* B172: a 25 x 17 px link, 40 px to tap. */}
        <HitArea x={8} y={12} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Edit</RNText>
      </Pressable>
    </View>
  );
  const divider = <View style={{ height: 1, backgroundColor: t.colors.line }} />;
  return (
    <>
      {heading('Ready to post?', 'Check it over. Tap Edit on anything to change it.')}
      <View style={{ marginTop: 20, ...cardSurface(t, 20), overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.colors.accentSoft, paddingHorizontal: 16, paddingVertical: 9 }}>
          <RNText style={tx('700', 11, t.colors.accentDeep, { letterSpacing: 1.2, flex: 1 })}>AS WORKERS WILL SEE IT</RNText>
          <Pressable onPress={() => reopen('brief')} hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }} accessibilityRole="button" accessibilityLabel="Edit your post">
            <HitArea x={8} y={12} />
            <RNText style={tx('700', 12, t.colors.accentDeep)}>Edit</RNText>
          </Pressable>
        </View>
        <View style={{ padding: 16 }}>
          {/* The rewrite itself is asked for on step 3; Review shows the post as it now stands, with its badge. */}
          {aiBadge}
          <RNText style={tx('800', 18, t.colors.ink, { letterSpacing: -0.3, marginBottom: 12 })}>{title.trim()}</RNText>
          <TaskDescription text={description} title={title} size="sm" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
            <View style={{ backgroundColor: t.colors.surface2, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 }}>
              <RNText style={tx('600', 11, t.colors.text)}>{category}</RNText>
            </View>
            {media ? (
              <View style={{ backgroundColor: t.colors.surface2, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 }}>
                <RNText style={tx('600', 11, t.colors.text)}>With attachment</RNText>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      <View style={{ marginTop: 12, ...cardSurface(t, 20), paddingHorizontal: 16, paddingVertical: 4 }}>
        {hunt
          ? row('clock', 'Find it within', HUNT_WINDOWS.find((w) => w.key === hunt.window)?.label ?? '', 'when')
          : row('clock', 'Close this task by', openEnded ? 'No fixed date · open task' : `${whenKey === 'custom' ? 'A date you picked' : whenLabel} · ${formatDeadline(due)}`, 'when')}
        {divider}
        {row('tag', 'Budget', `${priceWords}${topUpPct ? ` · incl. ${topUpPct}% top up` : ''}${split ? ` · in ${split} steps` : ''}`, 'budget')}
        {divider}
        {row('pin', 'Where', whereLabel, 'providers')}
        {divider}
        {row(mode === 'auto' ? 'bolt' : 'users', 'How you hire', hireLabel, 'providers')}
        {divider}
        {row('sparkle', 'Options', optionsSummary(opts).join(' · ') || 'None', 'options')}
      </View>
      {crewSize > 1 ? (
        <RNText style={tx('600', 12, t.colors.accentDeep, { marginTop: 8, marginLeft: 4 })}>
          {crewSize} workers, {rupees(crewShareMinor(price * 100, crewSize) / 100)} each. Each one is hired and held for separately.
        </RNText>
      ) : null}

      <View style={{ marginTop: 12, ...cardSurface(t, 20), padding: 16, gap: 8 }}>
        <FeeBreakdown offerMinor={price * 100} feeRate={fees.posterFee} feeMinor={feeMinor} offerLabel={opts.hunt ? 'Reward' : undefined} />
        {opts.hunt ? null : (
          <RNText style={tx('400', 11, t.colors.muted, { lineHeight: 16 })}>
            The final figure follows the offer you accept.
          </RNText>
        )}
      </View>

      {/* Two promises just above "Post my request" (plan item 3): what stays private, and when money moves. */}
      <View style={{ marginTop: 12, borderRadius: 20, backgroundColor: t.colors.accentSoft, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}>
        <Pledge
          icon="lock"
          text={
            remote
              ? 'Your phone number stays hidden until the work starts.'
              : 'Your number and exact address stay hidden. Workers see only the area until you pick one.'
          }
        />
        <Pledge icon="shield" text="Nothing is paid now. When you pick someone, TaskDrop holds the money until you approve the work." />
        {postPoints({ auto: mode === 'auto', hunt: Boolean(hunt), repeats: Boolean(opts.repeat), cancelRate: fees.cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT }).map((p) => (
          <Pledge key={p.text} icon={p.icon} text={p.text} />
        ))}
      </View>
      <Pressable {...linkTo('/help', () => go('help'))} accessibilityRole="link" accessibilityLabel={`${NOT_ALLOWED_LINE} See all`} hitSlop={8} style={{ marginTop: 12 }}>
        <RNText style={tx('400', 12, t.colors.muted, { lineHeight: 17 })}>
          {NOT_ALLOWED_LINE} <RNText style={tx('700', 12, t.colors.accentDeep)}>See all</RNText>
        </RNText>
      </Pressable>
    </>
  );
}
