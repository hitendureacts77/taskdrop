import type { ReactNode } from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import { TIMING } from '@taskdrop/rules';
import { useTheme } from '../providers/ThemeProvider';
import { Icon, type IconName } from './Icon';
import { tx } from './primitives';
import { cardSurface } from './ui';
import {
  dayShort,
  dayTime,
  reportOutcome,
  reportSteps,
  workDeadline,
  workNowLine,
  workTrackSteps,
  type TrackTask,
} from '../lib/taskProgress';

/**
 * Two cards for the top of a task page (owner video notes, 4 Dec 2026, V07): the work tracker for a hired task
 * and the report card for a task that is, or was, reported. Both draw a vertical stepper: done steps filled,
 * the current one ringed and bold, later ones grey. Shapes and words come from lib/taskProgress (tested).
 */

type StepState = 'done' | 'now' | 'next';

function Stepper({ steps }: { steps: { label: string; state: StepState; at?: string | null; icon?: IconName }[] }) {
  const t = useTheme();
  return (
    <View accessibilityRole="list">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const done = s.state === 'done';
        const now = s.state === 'now';
        return (
          <View
            key={s.label}
            accessible
            accessibilityLabel={`${s.label}${done ? ', done' : now ? ', happening now' : ', not yet'}${s.at ? `, ${dayShort(new Date(s.at))}` : ''}`}
            style={{ flexDirection: 'row', gap: 12 }}
          >
            <View style={{ alignItems: 'center', width: 22 }}>
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: done ? t.colors.accent : now ? t.colors.accentSoft : t.colors.surface,
                  borderWidth: done ? 0 : 2,
                  borderColor: now ? t.colors.accent : t.colors.line,
                }}
              >
                {done ? <Icon name="check" size={12} color={t.colors.onAccent} strokeWidth={2.8} /> : now ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.accent }} /> : null}
              </View>
              {last ? null : <View style={{ width: 2, flex: 1, minHeight: 12, backgroundColor: done ? t.colors.accent : t.colors.line, borderRadius: 1 }} />}
            </View>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingBottom: last ? 0 : 14, paddingTop: 2 }}>
              <RNText style={tx(now ? '800' : done ? '700' : '500', 13.5, now || done ? t.colors.ink : t.colors.muted, { flex: 1, lineHeight: 18 })}>
                {s.label}
              </RNText>
              {s.at ? <RNText style={tx('600', 12, t.colors.muted, { fontVariant: ['tabular-nums'], lineHeight: 18 })}>{dayShort(new Date(s.at))}</RNText> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function CardHead({ icon, title, tone = 'accent' }: { icon: IconName; title: string; tone?: 'accent' | 'signal' }) {
  const t = useTheme();
  const fg = tone === 'signal' ? t.colors.signalDeep : t.colors.accentDeep;
  const bg = tone === 'signal' ? t.colors.signalSoft : t.colors.accentSoft;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
      <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={16} color={fg} />
      </View>
      <RNText accessibilityRole="header" style={tx('800', 15.5, t.colors.ink, { flex: 1, letterSpacing: -0.2 })}>
        {title}
      </RNText>
    </View>
  );
}

/** The "what's happening now" box under a stepper. */
function NowBox({ text, tone = 'accent', title = 'WHAT’S HAPPENING NOW' }: { text: string; tone?: 'accent' | 'signal' | 'gold'; title?: string }) {
  const t = useTheme();
  const look =
    tone === 'signal'
      ? { bg: t.colors.signalSoft, fg: t.colors.signalDeep }
      : tone === 'gold'
        ? { bg: t.colors.goldSoft, fg: t.colors.goldInk }
        : { bg: t.colors.accentSoft, fg: t.colors.accentDeep };
  return (
    <View accessibilityLiveRegion="polite" style={{ marginTop: 14, backgroundColor: look.bg, borderRadius: 12, padding: 12 }}>
      <RNText style={tx('700', 11, look.fg, { letterSpacing: 0.4, marginBottom: 3 })}>{title}</RNText>
      <RNText style={tx('500', 13, look.fg, { lineHeight: 19 })}>{text}</RNText>
    </View>
  );
}

/**
 * The work tracker on the customer's task page: what happened before the hire (`before`: task created, offers),
 * then Hired -> Paid and held -> Work started -> Work sent -> Approved and paid, each with its date, one plain "what's happening now" line and the deadline. The page's own buttons
 * (pay, review the work, open the live work page) stay where they are.
 */
export function WorkTracker({
  task,
  hiredAt,
  workerName,
  before = [],
  style,
}: {
  task: TrackTask;
  hiredAt: string | null | undefined;
  workerName: string;
  before?: { label: string; at: string | null }[];
  style?: object;
}) {
  const t = useTheme();
  const steps = [...before.map((b) => ({ ...b, state: 'done' as const })), ...workTrackSteps(task, hiredAt)];
  const deadline = workDeadline(task, Date.now());
  const line = workNowLine(task, workerName, { autoDays: TIMING.REVIEW_WINDOW_DAYS });
  const tone = task.status === 'OVERDUE' ? 'signal' : task.status === 'WORK_DONE' || (task.status === 'LOCKED' && !task.funded_at) ? 'gold' : 'accent';
  return (
    <View style={[{ ...cardSurface(t, 18), padding: 16 }, style]}>
      <CardHead icon="trending" title="Work progress" />
      <Stepper steps={steps} />
      {deadline ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
          <Icon name="clock" size={15} color={deadline.late ? t.colors.signalDeep : t.colors.ink} />
          <RNText style={tx('700', 13, deadline.late ? t.colors.signalDeep : t.colors.ink, { flex: 1, fontVariant: ['tabular-nums'] })}>{deadline.text}</RNText>
        </View>
      ) : null}
      {line ? <NowBox text={line} tone={tone} /> : null}
    </View>
  );
}

export type ReportInfo = { reason: string; mine: boolean; at?: string | null };

/**
 * The report card for a task that is, or was, reported (role: the customer's page or the worker's). Who reported
 * it and when, the reason, the proof of work if any was sent, the money held, the stepper Reported -> TaskDrop
 * is reviewing -> Decision, what happens next and a way to add information. With no report row (old or seeded
 * data) it says so plainly instead of showing nothing.
 */
export function ReportCard({
  role,
  status,
  report,
  otherName,
  heldText,
  refundTo,
  proof,
  onAddInfo,
  onOpenProof,
  style,
}: {
  role: 'poster' | 'worker';
  status: string;
  /** undefined while loading; null when no report was found. */
  report: ReportInfo | null | undefined;
  /** The other side: the worker's name on the customer's page, the customer's on the worker's. */
  otherName: string;
  /** "₹412": what is held for the task (shown while the report is open). */
  heldText: string | null;
  /** Where the customer's money goes back to. */
  refundTo: 'source' | 'wallet';
  /** The latest proof of work sent; null when none was sent; undefined when the page shows the proof itself. */
  proof?: { summary: string; files: number; at: string } | null;
  onAddInfo: () => void;
  onOpenProof?: () => void;
  style?: object;
}) {
  const t = useTheme();
  const outcome = reportOutcome(status);
  const open = outcome === 'open';
  const poster = role === 'poster';
  const who = report == null ? null : report.mine ? 'You' : otherName ? otherName.charAt(0).toUpperCase() + otherName.slice(1) : poster ? 'The worker' : 'The customer';
  // Only a payment-company hold can be split (migration 255); the old wallet path cannot.
  const split = refundTo === 'source' ? ', or it is split between you' : '';
  const dest = refundTo === 'source' ? 'the card or UPI you paid with' : 'your wallet';
  // Said once a screen (owner, 4 Dec 2026): the stepper says TaskDrop is reviewing or has decided and the Money row
  // says it is held, so this box only adds what can come of it. On the worker's page the banner above says how the
  // task ended ("Approved and paid"), so a decided report there adds only what the banner does not say.
  const Other = otherName ? otherName.charAt(0).toUpperCase() + otherName.slice(1) : otherName;
  const next = open
    ? poster
      ? `${Other} is paid, or you get your money back${split}. You will get a notification with the decision.`
      : `You are paid, or the customer gets the money back${split}. You will get a notification with the decision.`
    : !poster
      ? outcome === 'worker'
        ? 'The decision and the reasons were sent to you as a notification.'
        : 'The customer gets the money back, so this task is not paid. The reasons were sent to you as a notification.'
      : outcome === 'worker'
        ? `${Other} was paid all or part of the price, and any part for you goes back to ${dest}. The reasons were sent to you as a notification.`
        : `You get your money back, to ${dest}. The reasons were sent to you as a notification.`;

  const row = (label: string, value: ReactNode) => (
    <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: t.colors.line }}>
      <RNText style={tx('500', 12.5, t.colors.muted, { width: '34%', lineHeight: 18 })}>{label}</RNText>
      <View style={{ flex: 1 }}>{typeof value === 'string' ? <RNText style={tx('700', 13, t.colors.ink, { lineHeight: 18 })}>{value}</RNText> : value}</View>
    </View>
  );

  return (
    <View style={[{ ...cardSurface(t, 18), padding: 16, borderColor: open ? t.colors.signal : t.colors.line, borderWidth: open ? 1.5 : 1 }, style]}>
      {/* Not "Problem reported": the status chip (customer) or the card's first row already says it. */}
      <CardHead icon="gavel" title={open ? 'Report details' : 'Report decided'} tone={open ? 'signal' : 'accent'} />

      {report === undefined ? (
        <RNText style={tx('500', 13, t.colors.muted)}>Loading the report…</RNText>
      ) : report === null ? (
        <RNText style={tx('500', 13, t.colors.text, { lineHeight: 19 })}>
          We could not find the details of this report (it may be an older one). TaskDrop’s team still has it. Send them more information below if you want to add anything.
        </RNText>
      ) : (
        <View style={{ borderTopWidth: 1, borderTopColor: t.colors.line }}>
          {row(
            'Reported by',
            <View>
              <RNText style={tx('700', 13, t.colors.ink, { lineHeight: 18 })}>{who}</RNText>
              {report.at ? <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })}>{dayTime(new Date(report.at))}</RNText> : null}
            </View>,
          )}
          {row('Reason', report.reason?.trim() ? `“${report.reason.trim()}”` : 'No reason was written')}
          {proof === undefined
            ? null
            : proof
            ? row(
                'Proof of work',
                <View>
                  <RNText style={tx('500', 13, t.colors.ink, { lineHeight: 18 })} numberOfLines={3}>
                    {proof.summary || 'Sent without a note'}
                  </RNText>
                  <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })}>
                    {proof.files > 0 ? `${proof.files} ${proof.files === 1 ? 'file' : 'files'} · ` : ''}sent {dayShort(new Date(proof.at))}
                  </RNText>
                  {onOpenProof ? (
                    <Pressable onPress={onOpenProof} accessibilityRole="link" hitSlop={6} style={{ marginTop: 4 }}>
                      <RNText style={tx('700', 12.5, t.colors.accentDeep)}>See the proof</RNText>
                    </Pressable>
                  ) : null}
                </View>,
              )
            : row('Proof of work', 'None sent before the report')}
          {open && heldText ? row('Money', `${heldText} held`) : null}
        </View>
      )}

      <View style={{ marginTop: 16 }}>
        <Stepper steps={reportSteps(outcome)} />
      </View>
      <NowBox text={next} tone={open ? 'signal' : 'accent'} title={open ? 'WHAT CAN HAPPEN NEXT' : 'THE RESULT'} />

      {open ? (
        <Pressable
          onPress={onAddInfo}
          accessibilityRole="button"
          style={({ pressed }) => ({
            marginTop: 12,
            minHeight: 44,
            borderRadius: 999,
            borderWidth: 1.5,
            borderColor: t.colors.line,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 8,
            transform: [{ scale: pressed ? 0.98 : 1 }],
          })}
        >
          <Icon name="help" size={15} color={t.colors.ink} />
          <RNText style={tx('700', 13.5, t.colors.ink)}>Add information for TaskDrop</RNText>
        </Pressable>
      ) : null}
    </View>
  );
}
