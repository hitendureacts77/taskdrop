import { View, Text as RNText, ScrollView, Pressable } from 'react-native';
import { Icon, type IconName } from '../../components/Icon';
import { EmptyState, PrimaryButton, rupees, timeAgo } from '../../components/kit';
import { FadeIn, tx } from '../../components/primitives';
import { AvatarPresence, PresenceLabel } from '../../components/PresenceDot';
import { MAX_INVITES, inviteButtonLabel, togglePick } from '../../lib/inviteText';
import { formatDeadline } from '../../components/DateTimeSheet';
import { messageWithoutTiming, offerTimingLine } from '../../lib/offerTiming';
import { experienceLine } from '../../lib/experience';
import { countOf } from '../../lib/plural';
import { QUOTE_FILTERS } from './shared';
import { buildTaskManageCards } from './buildTaskManageCards';

export function buildTaskManageOffers(s: ReturnType<typeof buildTaskManageCards>) {
  const { t, desktop, go, bids, folded, declineQ, setDeclineAsk, quoteFilter, setQuoteFilter, setSelecting, inviteMode, setInviteMode, picked, setPicked, inviting, task, worker, roundLive, keepsOffer, sendInvites, visibleBids, card, datePassed, toldCard, invitesCard } = s;
  const offers = (
    <>
      {worker ? (
        <View style={card}>
          {/* No "WORKER" caption: the tab (or the column heading) over this card is already called Worker. */}
          <Pressable
            onPress={() => go('publicProfile', { userId: worker.id })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
            accessibilityRole="button"
          >
            <View style={{ width: 42, height: 42, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
              <RNText style={tx('800', 16, '#FFFFFF')}>{worker.display_name.charAt(0).toUpperCase()}</RNText>
            </View>
            <View style={{ flex: 1 }}>
              <RNText style={tx('700', 15, t.colors.ink)}>{worker.display_name}</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>
                {worker.worker_rating_count > 0
                  ? `★ ${Number(worker.worker_rating_avg).toFixed(1)} · ${countOf(worker.worker_rating_count, 'review')}`
                  : 'New worker'}
              </RNText>
            </View>
            <Icon name="chevronRight" size={16} color={t.colors.muted} />
          </Pressable>
          <Pressable
            onPress={() => go('chat', { taskId: task.id, title: task.title })}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14, borderWidth: 1.5, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft, borderRadius: 999, minHeight: 46, transform: [{ scale: pressed ? 0.97 : 1 }] })}
            accessibilityRole="button"
          >
            <Icon name="chat" size={16} color={t.colors.accentDeep} />
            <RNText style={tx('700', 14, t.colors.accentDeep)}>Message</RNText>
          </Pressable>
        </View>
      ) : null}

      {task.status === 'OPEN' ? (
        bids.length === 0 ? (
          // The waiting notice already says a notification comes with the first offer; the empty state is only for
          // a task without that notice (a service listing).
          toldCard ?? <EmptyState icon="users" title="No offers yet" body="You’ll get a notification when an offer comes in." />
        ) : (
          <>
            {invitesCard}
            {bids.length >= 2 && !roundLive ? (
              <View style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Pressable
                  onPress={() => {
                    setInviteMode((v) => !v);
                    setPicked([]);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: inviteMode }}
                  style={({ pressed }) => ({
                    paddingVertical: 9,
                    paddingHorizontal: 15,
                    borderRadius: 999,
                    borderWidth: 1.5,
                    borderColor: t.colors.accentBorder,
                    backgroundColor: inviteMode ? t.colors.accentSoft : t.colors.surface,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  })}
                >
                  <RNText style={tx('700', 13, t.colors.accentDeep)}>{inviteMode ? 'Done inviting' : 'Invite several'}</RNText>
                </Pressable>
                {inviteMode ? (
                  <RNText style={tx('400', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>
                    Tick up to {MAX_INVITES} offers. The first to accept gets the task.
                  </RNText>
                ) : null}
              </View>
            ) : null}
            {inviteMode ? (
              <View style={{ marginTop: 12 }}>
                <PrimaryButton
                  label={inviteButtonLabel(picked.length)}
                  onPress={() => void sendInvites()}
                  busy={inviting}
                  disabled={picked.length === 0}
                />
              </View>
            ) : null}
            {roundLive ? null : (
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 14, lineHeight: 17 })}>
                {/* How many is on the tab ("Worker offers (3)"); this line only says what to do. */}
                {bids.length === 1 ? 'Select it now, or wait for more.' : 'Filter them, then select the one you want.'}
              </RNText>
            )}
            {/* Desktop: the filters wrap inside the column instead of scrolling sideways (the last one was cut off). */}
            <ScrollView
              horizontal={!desktop}
              scrollEnabled={!desktop}
              showsHorizontalScrollIndicator={false}
              style={{ marginTop: 12, marginHorizontal: desktop ? 0 : -20, flexGrow: 0 }}
              contentContainerStyle={{ paddingHorizontal: desktop ? 0 : 20, gap: 8, ...(desktop ? { flexDirection: 'row', flexWrap: 'wrap' } : null) }}
            >
              {QUOTE_FILTERS.map((f) => {
                const on = quoteFilter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setQuoteFilter(f.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingVertical: 8,
                      paddingHorizontal: 13,
                      borderRadius: 999,
                      backgroundColor: on ? t.colors.ink : t.colors.surface,
                      borderWidth: 1,
                      borderColor: on ? t.colors.ink : t.colors.line,
                      transform: [{ scale: pressed ? 0.95 : 1 }],
                    })}
                  >
                    {f.key === 'newest' ? <Icon name="filter" size={13} color={on ? t.colors.bg : t.colors.muted} /> : null}
                    <RNText style={tx('700', 12, on ? t.colors.bg : t.colors.ink)}>{f.label}</RNText>
                  </Pressable>
                );
              })}
            </ScrollView>
            {visibleBids.length === 0 ? (
              <View style={[card, { alignItems: 'center', paddingVertical: 22 }]}>
                <RNText style={tx('700', 14, t.colors.ink)}>No offers within your budget yet</RNText>
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, textAlign: 'center' })}>
                  Try another filter, or wait for more offers to come in.
                </RNText>
              </View>
            ) : null}
            {visibleBids.map((b, i) => {
              const who = b.profiles;
              const name = who?.display_name || (who?.username ? '@' + who.username : 'Worker');
              const diff = b.price_minor - task.benchmark_minor;
              // When they can finish (plan 1.19 J, 26 Nov): a date, hours, or more time than the customer's date.
              const timing = offerTimingLine(b as { proposed_due_at?: string | null; message?: string | null }, datePassed ? null : task.due_at, (d) => formatDeadline(d));
              const shownMessage = messageWithoutTiming(b.message);
              if (folded.includes(b.id)) {
                return (
                  <View
                    key={b.id}
                    style={[card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: t.colors.surface2 }]}
                  >
                    <RNText style={tx('600', 13, t.colors.muted)} numberOfLines={1}>{`${name} · Declined`}</RNText>
                    <RNText
                      accessibilityRole="button"
                      onPress={() => declineQ.current?.undo(b.id)}
                      style={tx('800', 13, t.colors.accentDeep, { paddingVertical: 4, paddingLeft: 12 })}
                    >
                      Undo
                    </RNText>
                  </View>
                );
              }
              return (
                <FadeIn key={b.id} duration={300} delay={Math.min(i, 6) * 50}>
                  <View style={card}>
                    <Pressable
                      onPress={() => who && go('publicProfile', { userId: who.id })}
                      accessibilityRole="button"
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}
                    >
                      <View>
                        <View style={{ width: 40, height: 40, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
                          <RNText style={tx('800', 15, '#FFFFFF')}>{(who?.display_name || '?').charAt(0).toUpperCase()}</RNText>
                        </View>
                        <AvatarPresence lastSeen={who?.last_seen_at} ring={t.colors.surface} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>{name}</RNText>
                        {who?.username && who.display_name ? (
                          <RNText style={tx('500', 11, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>@{who.username}</RNText>
                        ) : null}
                        {/* Wraps: a long "Last seen 2 days ago" must drop to the next line, not run under the price. */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, marginTop: 2 }}>
                          <RNText style={tx('600', 11, who && who.worker_rating_count > 0 ? t.colors.goldInk : t.colors.muted)}>
                            {experienceLine(who?.worker_rating_avg, who?.worker_rating_count, b.worker_jobs_done)}
                          </RNText>
                          <PresenceLabel lastSeen={who?.last_seen_at} />
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                        <RNText style={tx('800', 17, t.colors.ink)}>{rupees(b.price_minor / 100)}</RNText>
                        <RNText style={tx('600', 10, diff > 0 ? t.colors.goldInk : t.colors.accentDeep, { marginTop: 1 })}>
                          {diff === 0 ? 'Your budget' : diff > 0 ? `${rupees(diff / 100)} over budget` : `${rupees(-diff / 100)} under budget`}
                        </RNText>
                      </View>
                    </Pressable>
                    {timing?.kind === 'more' ? (
                      <View style={{ marginTop: 10, borderLeftWidth: 3, borderLeftColor: t.colors.accent, paddingLeft: 10 }}>
                        <RNText style={tx('700', 12.5, t.colors.accentDeep)}>{timing.text}</RNText>
                        <RNText style={tx('500', 11.5, t.colors.muted, { marginTop: 2 })}>{timing.yours}</RNText>
                        {timing.reason ? (
                          <RNText style={tx('400', 12.5, t.colors.text, { marginTop: 4, lineHeight: 18 })}>“{timing.reason}”</RNText>
                        ) : null}
                      </View>
                    ) : timing ? (
                      <RNText style={tx('700', 12.5, t.colors.accentDeep, { marginTop: 10 })}>{timing.text}</RNText>
                    ) : null}
                    {shownMessage ? (
                      <View style={{ marginTop: 11, backgroundColor: t.colors.surface2, borderRadius: 10, padding: 11 }}>
                        <RNText style={tx('400', 13, t.colors.text, { lineHeight: 19 })} numberOfLines={4}>“{shownMessage}”</RNText>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
                      <View style={{ flex: 1 }}>
                        <RNText style={tx('400', 11, t.colors.muted)}>Offered {timeAgo(b.created_at)}</RNText>
                        <RNText style={tx('600', 11, t.colors.text, { marginTop: 2 })}>
                          Done in ~{Math.max(1, Math.round(b.time_limit_minutes / 60))} hr{Math.round(b.time_limit_minutes / 60) === 1 ? '' : 's'}
                        </RNText>
                      </View>
                      {inviteMode ? (
                        <Pressable
                          onPress={() => setPicked((p) => togglePick(p, b.id))}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: picked.includes(b.id) }}
                          accessibilityLabel={`Invite ${name}, offer of ${rupees(b.price_minor / 100)}`}
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            paddingVertical: 10,
                            paddingHorizontal: 16,
                            borderRadius: 999,
                            borderWidth: 1.5,
                            borderColor: picked.includes(b.id) ? t.colors.btn : t.colors.line,
                            backgroundColor: picked.includes(b.id) ? t.colors.btn : t.colors.surface,
                            transform: [{ scale: pressed ? 0.96 : 1 }],
                          })}
                        >
                          {picked.includes(b.id) ? <Icon name="check" size={14} color={t.colors.onAccent} strokeWidth={2.4} /> : null}
                          <RNText style={tx('800', 13, picked.includes(b.id) ? t.colors.onAccent : t.colors.ink)}>
                            {picked.includes(b.id) ? 'Ticked' : 'Tick to invite'}
                          </RNText>
                        </Pressable>
                      ) : null}
                    </View>
                    {!inviteMode && !(roundLive && keepsOffer(b)) ? (
                      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                        {/* No "Choose" while invites are out; the Invites card above leads on. */}
                        {roundLive ? null : (
                        <View style={{ flex: 2 }}>
                      <Pressable
                        onPress={() =>
                          setSelecting({
                            bidId: b.id,
                            workerId: (b as { worker_id?: string | null }).worker_id ?? null,
                            name,
                            priceMinor: b.price_minor,
                            dueAt: (b as { proposed_due_at?: string | null }).proposed_due_at ?? null,
                            ...(timing?.kind === 'more' ? { newDate: timing.text.replace('Asks for more time: ', '') } : null),
                          })
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${name}'s offer of ${rupees(b.price_minor / 100)}`}
                        style={({ pressed }) => ({
                          justifyContent: 'center',
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingVertical: 10,
                          paddingHorizontal: 16,
                          borderRadius: 999,
                          backgroundColor: t.colors.btn,
                          transform: [{ scale: pressed ? 0.96 : 1 }],
                        })}
                      >
                        <Icon name="check" size={14} color={t.colors.onAccent} strokeWidth={2.4} />
                        <RNText style={tx('800', 13, t.colors.onAccent)}>{timing?.kind === 'more' ? 'Choose with the new date' : 'Choose this offer'}</RNText>
                      </Pressable>
                        </View>
                        )}
                        {keepsOffer(b) ? null : (
                        <Pressable
                          onPress={() => setDeclineAsk({ id: b.id, name })}
                          accessibilityRole="button"
                          accessibilityLabel={`Decline ${name}'s offer`}
                          style={({ pressed }) => ({
                            flex: 1,
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingVertical: 10,
                            borderRadius: 999,
                            borderWidth: 1.5,
                            borderColor: t.colors.line,
                            transform: [{ scale: pressed ? 0.96 : 1 }],
                          })}
                        >
                          <RNText style={tx('800', 13, t.colors.ink)}>Decline</RNText>
                        </Pressable>
                        )}
                      </View>
                    ) : null}
                  </View>
                </FadeIn>
              );
            })}
          </>
        )
      ) : !worker ? (
        <EmptyState icon="briefcase" title="No one is on this task" />
      ) : null}
    </>
  );
  const colHead = (icon: IconName, label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 }}>
      <Icon name={icon} size={17} color={t.colors.accentDeep} />
      <RNText style={tx('800', 16, t.colors.ink, { letterSpacing: -0.3 })}>{label}</RNText>
    </View>
  );

  return { ...s, offers, colHead };
}
