import { View, Text as RNText, Pressable } from 'react-native';
import { PersonTheme, useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { HitArea, tx } from '../primitives';
import { useLayout } from '../../lib/layout';
import { presenceOf } from '../../lib/presence';
import type { Bit, CardHint, PillTone } from '../../lib/myTasksBoard';

/**
 * Small pieces shared by the My tasks / My work cards, the "Needs you now" card and the desktop tables
 * (D31 v11). Colours come from the theme; on the Earn side `accent*` is the royal blue set.
 */

export type BoxTone = 'accent' | 'gold' | 'signal';

/** Background and ink of a tinted box or icon tile. */
export function useToneSet(tone: BoxTone): { bg: string; fg: string } {
  const t = useTheme();
  if (tone === 'gold') return { bg: t.colors.goldSoft, fg: t.colors.goldInk };
  if (tone === 'signal') return { bg: t.colors.signalSoft, fg: t.colors.signalDeep };
  return { bg: t.colors.accentSoft, fg: t.colors.accentDeep };
}

/**
 * A button: `primary` is the filled deep shade, `quiet` the grey one beside it, `outline` the bordered one the
 * desktop rows and Edit offer use. `big` fills its row (cards); small hugs its label (table rows).
 */
export function ActionButton({
  label,
  onPress,
  kind = 'primary',
  big = false,
  a11y,
  row = false,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'quiet' | 'outline';
  big?: boolean;
  /** Desktop table rows (design section 3): a 32 px rectangle that hugs its words, no extra padding. */
  row?: boolean;
  /** What a screen reader says, e.g. "Choose an offer: Fix a fan". */
  a11y?: string;
}) {
  const t = useTheme();
  const { scale } = useLayout();
  const filled = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flex: big ? 1 : undefined,
        alignItems: 'center',
        justifyContent: 'center',
        ...(row ? { height: 32 / scale, minWidth: 80 / scale } : null),
        paddingVertical: row ? 0 : big ? 13 : 8,
        paddingHorizontal: row ? 16 : big ? 12 : 14,
        borderRadius: big ? 14 : 10,
        backgroundColor: filled ? t.colors.btn : kind === 'quiet' ? t.colors.surface2 : t.colors.surface,
        borderWidth: filled ? 0 : 1,
        borderColor: kind === 'outline' ? t.colors.accentBorder : t.colors.line,
        opacity: hovered ? 0.92 : 1,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <RNText numberOfLines={1} style={tx('800', big ? 14 : 13, filled ? t.colors.onBtn : kind === 'outline' ? t.colors.accentDeep : t.colors.ink)}>
        {label}
      </RNText>
    </Pressable>
  );
}

/** The tinted "Next step" box: one sentence, with the deadline when there is one. */
export function NextStepBox({ tone, label, children }: { tone: BoxTone; label?: string; children: React.ReactNode }) {
  const c = useToneSet(tone);
  return (
    <View style={{ backgroundColor: c.bg, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 11 }}>
      {label ? <RNText style={tx('800', 10, c.fg, { letterSpacing: 1.2, marginBottom: 4 })}>{label}</RNText> : null}
      <RNText style={tx('500', 13, c.fg, { lineHeight: 19 })}>{children}</RNText>
    </View>
  );
}

/** A round initial for a person (no photo is loaded in these lists). */
export function Initial({ name, size = 36, tinted = false }: { name: string | null | undefined; size?: number; tinted?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tinted ? t.colors.accentSoft : t.colors.surface2,
        borderWidth: tinted ? 1 : 0,
        borderColor: t.colors.accentBorder,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <RNText style={tx('800', size * 0.4, tinted ? t.colors.accentDeep : t.colors.ink)}>{(name || '?').charAt(0).toUpperCase()}</RNText>
    </View>
  );
}

/** A square icon tile in a tone (the "Needs you now" rows, the desktop table's task column). */
export function IconTile({ icon, tone, size = 36 }: { icon: IconName; tone: BoxTone; size?: number }) {
  const c = useToneSet(tone);
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.47} color={c.fg} strokeWidth={1.9} />
    </View>
  );
}

/** The ⋯ card menu button: an 18 px icon with a 42 px tap area on the web too (W2-1). */
export function DotsButton({ onPress, boxed = false }: { onPress: () => void; boxed?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={boxed ? 4 : 12}
      accessibilityRole="button"
      accessibilityLabel="Task options"
      style={
        boxed
          ? { width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surface }
          : undefined
      }
    >
      {boxed ? null : <HitArea x={12} y={12} />}
      <Icon name="dots" size={18} color={t.colors.muted} strokeWidth={2.4} />
    </Pressable>
  );
}

/** A small round chat button on hired work (chat is only open once an offer is accepted). */
export function ChatButton({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel="Chat"
      style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surface }}
    >
      <Icon name="chat" size={16} color={t.colors.accentDeep} />
    </Pressable>
  );
}

/** The poster's 5-step track: thin segments with the step names under them, the current one in bold. */
export function SegmentTrack({ stages, stage, compact = false }: { stages: readonly string[]; stage: number; compact?: boolean }) {
  const t = useTheme();
  const name = stage > 0 ? stages[stage - 1] : 'Closed';
  return (
    <View accessible accessibilityLabel={stage > 0 ? `Step ${stage} of ${stages.length}: ${name}` : 'Closed'}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {stages.map((s, k) => (
          <View key={s} style={{ flex: 1, height: compact ? 4 : 3, borderRadius: 2, backgroundColor: k < stage ? t.colors.accent : t.colors.line }} />
        ))}
      </View>
      {compact ? (
        <RNText style={tx('700', 12.5, stage > 0 ? t.colors.ink : t.colors.muted, { marginTop: 7 })}>{name}</RNText>
      ) : (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: 5 }}>
          {stages.map((s, k) => (
            <RNText key={s} numberOfLines={1} style={tx(k === stage - 1 ? '800' : '500', 10, k === stage - 1 ? t.colors.ink : t.colors.muted, { flex: 1 })}>
              {s}
            </RNText>
          ))}
        </View>
      )}
    </View>
  );
}

/** The worker's track: dots joined by a line, ticked up to the step reached (MyWork board). */
export function DotTrack({ stages, stage }: { stages: readonly string[]; stage: number }) {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel={`Step ${stage} of ${stages.length}: ${stages[Math.max(0, stage - 1)]}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {stages.map((s, k) => {
          const on = k < stage;
          return (
            <View key={s} style={{ flex: 1, alignItems: 'center' }}>
              {/* The line runs from the middle of one dot to the middle of the next. */}
              {k > 0 ? <View style={{ position: 'absolute', left: 0, right: '50%', top: 8, height: 2, backgroundColor: on ? t.colors.accent : t.colors.line }} /> : null}
              {k < stages.length - 1 ? (
                <View style={{ position: 'absolute', left: '50%', right: 0, top: 8, height: 2, backgroundColor: k + 1 < stage ? t.colors.accent : t.colors.line }} />
              ) : null}
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: on ? t.colors.accent : t.colors.surface,
                  borderWidth: on ? 0 : 1.5,
                  borderColor: t.colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {on ? <Icon name="check" size={11} color={t.colors.onAccent} strokeWidth={3} /> : null}
              </View>
              <RNText numberOfLines={1} style={tx(on ? '700' : '500', 10, on ? t.colors.ink : t.colors.muted, { marginTop: 5 })}>
                {s}
              </RNText>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** The desktop page header's button (right of the title): "Post a request" on Hire, "Offer a service" on Earn. */
export function HeaderButton({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 40,
        paddingHorizontal: 16,
        borderRadius: 12,
        backgroundColor: t.colors.btn,
        opacity: hovered ? 0.93 : 1,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Icon name="plus" size={16} color={t.colors.onBtn} strokeWidth={2.4} />
      <RNText style={tx('700', 14, t.colors.onBtn)}>{label}</RNText>
    </Pressable>
  );
}

// ------------------------------------------------------------------------------------------------
// The new task card pieces (1.19 row G): pill, face with the active-now dot, money block, thin track,
// date line, hint line. Theme tokens only; `accent*` is jade in Hire and royal blue in Earn.
// ------------------------------------------------------------------------------------------------

/** The status pill: words always, colour never alone. Ringed = waiting on you; coral = a problem; grey = the other person or closed. */
export function StatusPill({ label, tone, wrap = false }: { label: string; tone: PillTone; /** In a table column: long words take a second line, never spill into the next column. */ wrap?: boolean }) {
  const t = useTheme();
  const look =
    tone === 'problem'
      ? { bg: t.colors.signalSoft, fg: t.colors.signalDeep }
      : tone === 'wait'
        ? { bg: t.colors.surface2, fg: t.colors.ink }
        : tone === 'closed'
          ? { bg: t.colors.surface2, fg: t.colors.muted }
          : { bg: t.colors.accentSoft, fg: t.colors.accentDeep };
  return (
    <View
      accessibilityLabel={tone === 'you' ? `${label}, waiting on you` : label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: wrap ? 1 : 0,
        maxWidth: wrap ? '100%' : undefined,
        borderRadius: wrap ? 12 : 999,
        paddingVertical: tone === 'you' ? 2.5 : 4,
        paddingLeft: tone === 'you' ? 6.5 : 8,
        paddingRight: tone === 'you' ? 8.5 : 10,
        backgroundColor: look.bg,
        borderWidth: tone === 'you' ? 1.5 : 0,
        borderColor: t.colors.accentDeep,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: look.fg }} />
      <RNText numberOfLines={wrap ? 2 : 1} style={tx('800', 12, look.fg, wrap ? { flexShrink: 1 } : undefined)}>{label}</RNText>
    </View>
  );
}

/** A person's round initial with the green dot when they are active now. */
export function Face({
  name,
  lastSeen,
  size = 36,
  role,
}: {
  name: string | null | undefined;
  lastSeen?: string | null;
  size?: number;
  /** Tint the face in that side's palette (V08a, owner rule "two palettes": a customer jade, a worker blue). */
  role?: 'poster' | 'worker';
}) {
  const t = useTheme();
  const online = presenceOf(lastSeen).online;
  return (
    <View style={{ width: size, height: size }}>
      {role ? (
        <PersonTheme role={role}>
          <Initial name={name} size={size} tinted />
        </PersonTheme>
      ) : (
        <Initial name={name} size={size} />
      )}
      {online ? (
        <View
          accessibilityLabel="Active now"
          style={{ position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, backgroundColor: t.colors.online, borderWidth: 2, borderColor: t.colors.surface }}
        />
      ) : null}
    </View>
  );
}

/** A grey round tile with an icon, for "no one yet" and closed rows. */
export function QuietFace({ icon, size = 36 }: { icon: IconName; size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.42} color={t.colors.muted} />
    </View>
  );
}

/** Right side of the person row: a big tabular price and what it means ("held safely", "not paid yet"). */
export function MoneyBlock({ price, sub, held = false }: { price: string; sub?: string | null; held?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
      <RNText numberOfLines={1} style={tx('800', 19, t.colors.ink, { fontVariant: ['tabular-nums'], letterSpacing: -0.3 })}>{price}</RNText>
      {sub ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 1 }}>
          {held ? <Icon name="shield" size={12} color={t.colors.accentDeep} /> : null}
          <RNText numberOfLines={1} style={tx('700', 11, held ? t.colors.accentDeep : t.colors.muted)}>{sub}</RNText>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The thin 5-step track: only the steps that have happened are filled, never a part-filled next step (owner,
 * 4 Dec 2026). Each name sits under its own segment and may wrap to two lines ("Offers received" at 360 px).
 */
export function ThinTrack({ stages, stage }: { stages: readonly string[]; stage: number }) {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel={stage > 0 ? `Step ${stage} of ${stages.length}: ${stages[stage - 1]}` : 'Closed'} style={{ marginTop: 12 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {stages.map((s, k) => (
          <View key={s} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: k < stage ? t.colors.accent : t.colors.line }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
        {stages.map((s, k) => (
          <RNText
            key={s}
            numberOfLines={2}
            style={tx(k === stage - 1 ? '800' : '700', 10, k === stage - 1 ? t.colors.ink : t.colors.muted, { flex: 1, letterSpacing: 0.2, lineHeight: 13 })}
          >
            {s}
          </RNText>
        ))}
      </View>
    </View>
  );
}

/** The date line: a clock, then plain and bold parts. */
export function WhenLine({ bits, children }: { bits: Bit[]; children?: React.ReactNode }) {
  const t = useTheme();
  // Nothing to add (the pill already says it): no empty clock line.
  if (bits.length === 0 && !children) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 }}>
      <Icon name="clock" size={14} color={t.colors.muted} />
      <RNText style={tx('600', 12, t.colors.muted, { flex: 1 })}>
        {children}
        {bits.map((b, i) => (b.b ? <RNText key={i} style={tx('800', 12, t.colors.ink)}>{b.t}</RNText> : b.t))}
      </RNText>
    </View>
  );
}

/** The optional hint under the date: calm in the mode colour, grey, or coral for a problem. */
export function HintLine({ hint }: { hint: CardHint }) {
  const t = useTheme();
  const look =
    hint.tone === 'acc'
      ? { bg: t.colors.accentSoft, fg: t.colors.accentDeep }
      : hint.tone === 'coral'
        ? { bg: t.colors.signalSoft, fg: t.colors.signalDeep }
        : { bg: t.colors.surface2, fg: t.colors.muted };
  return (
    <View style={{ marginTop: 10, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: look.bg }}>
      <RNText style={tx('600', 12, look.fg, { lineHeight: 17 })}>{hint.text}</RNText>
    </View>
  );
}

/** The meta row at the top of a card: pill, "Category · Nearby · Area", then the ⋯ slot. */
export function CardTop({ pill, meta, right }: { pill: React.ReactNode; meta: string; right?: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {pill}
      <RNText numberOfLines={1} style={tx('600', 11.5, t.colors.muted, { flex: 1 })}>{meta}</RNText>
      {right}
    </View>
  );
}

/** The person row: face, name + sub, anything small beside it (chat), and the money block. */
export function PersonRow({
  face,
  name,
  sub,
  extra,
  money,
}: {
  face: React.ReactNode;
  name: React.ReactNode;
  sub?: React.ReactNode;
  extra?: React.ReactNode;
  money: React.ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
      {face}
      <View style={{ flex: 1, minWidth: 0 }}>
        {name}
        {sub ? <View style={{ marginTop: 1 }}>{sub}</View> : null}
      </View>
      {extra}
      {money}
    </View>
  );
}

/** Name text of a person row. */
export function PersonName({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <RNText numberOfLines={1} style={tx('800', 13.5, t.colors.ink)}>{children}</RNText>;
}

/** Small grey sub line of a person row ("★ 4.6 · Active now"). */
export function PersonSub({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <RNText numberOfLines={1} style={tx('600', 12, t.colors.muted)}>{children}</RNText>;
}

/** The button row: ONE main button (filled when the next step is yours, outline when you wait), plus an optional quiet one. */
export function CardAct({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>{children}</View>;
}
