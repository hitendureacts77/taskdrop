import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useActions } from '../providers/AppStateProvider';
import { hideLearnedSkill, learnedSkillLabel, myLearnedSkills, type LearnedSkill } from '../data/extras';
import { cardSurface } from './ui';
import { HitArea, tx } from './primitives';
import { Icon } from './Icon';

/**
 * Earn profile, "From your jobs" (row K): the skills TaskDrop learned from the jobs this worker finished
 * (migration 293), e.g. "Repairs ×3". Read-only; each can be hidden when it is wrong (it then stops counting
 * for Work for you) and shown again. Nothing here changes the skills the worker picked. Draws nothing until
 * there is at least one.
 */
/** Two chip rows: 32px chips, an 8px gap. */
const TWO_ROWS = 72;

export function LearnedSkills({ desk, refreshKey }: { desk: boolean; refreshKey?: unknown }) {
  const t = useTheme();
  const { flash } = useActions();
  const [list, setList] = useState<LearnedSkill[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Two rows of chips, then a Show more / Show less chip (task 1.31): the full height is measured, the box clips to two rows.
  const [open, setOpen] = useState(false);
  const [fullH, setFullH] = useState(0);

  useEffect(() => {
    let alive = true;
    myLearnedSkills()
      .then((rows) => alive && setList(rows))
      .catch(() => alive && setList((cur) => cur ?? []));
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  if (!list || list.length === 0) return null;
  const shown = list.filter((l) => !l.hidden);
  const hidden = list.filter((l) => l.hidden);

  const toggle = async (l: LearnedSkill) => {
    if (busy) return;
    setBusy(l.category_key);
    const next = !l.hidden;
    try {
      await hideLearnedSkill(l.category_key, next);
      setList((cur) => (cur ?? []).map((x) => (x.category_key === l.category_key ? { ...x, hidden: next } : x)));
      flash(next ? 'Hidden. It no longer counts for Work for you.' : 'Shown again.');
    } catch {
      flash('Could not change that. Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={desk ? { ...cardSurface(t, 18), padding: 20 } : { marginTop: 28 }}>
      <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>FROM YOUR TASKS</RNText>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6, lineHeight: 17 })}>
        Learned from the tasks you finished, so matching work finds you. Your own skills stay as you set them.
      </RNText>
      {shown.length > 0 && (
        <View style={{ marginTop: 12, ...(open || fullH <= TWO_ROWS ? {} : { maxHeight: TWO_ROWS, overflow: 'hidden' as const }) }}>
        <View
          onLayout={(e) => setFullH(e.nativeEvent.layout.height)}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        >
          {shown.map((l) => (
            <View
              key={l.category_key}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingLeft: 12,
                paddingRight: 6,
                height: 32,
                borderRadius: 999,
                backgroundColor: t.colors.accentSoft,
                borderWidth: 1,
                borderColor: t.colors.accentBorder,
              }}
            >
              <Icon name="check" size={12} color={t.colors.accentDeep} strokeWidth={2.4} />
              <RNText style={tx('700', 13, t.colors.accentDeep, { fontVariant: ['tabular-nums'] })}>{learnedSkillLabel(l)}</RNText>
              <Pressable
                onPress={() => void toggle(l)}
                disabled={busy !== null}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={`Hide ${learnedSkillLabel(l)}`}
                style={({ pressed }) => ({
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed || busy === l.category_key ? 0.5 : 1,
                })}
              >
                <HitArea x={6} y={8} />
                <Icon name="close" size={12} color={t.colors.accentDeep} strokeWidth={2.2} />
              </Pressable>
            </View>
          ))}
        </View>
        </View>
      )}
      {fullH > TWO_ROWS && (
        <Pressable
          onPress={() => setOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityLabel={open ? 'Show fewer skills' : 'Show more skills'}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 12,
            height: 32,
            marginTop: 8,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: t.colors.accentBorder,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{open ? 'Show less' : 'Show more'}</RNText>
          <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}>
            <Icon name="chevronRight" size={12} color={t.colors.accentDeep} strokeWidth={2.2} />
          </View>
        </Pressable>
      )}
      {hidden.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <RNText style={tx('600', 12, t.colors.muted)}>Hidden:</RNText>
          {hidden.map((l) => (
            <Pressable
              key={l.category_key}
              onPress={() => void toggle(l)}
              disabled={busy !== null}
              accessibilityRole="button"
              accessibilityLabel={`Show ${learnedSkillLabel(l)} again`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 10,
                height: 28,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.colors.line,
                opacity: pressed || busy === l.category_key ? 0.6 : 1,
              })}
            >
              <Icon name="eye" size={12} color={t.colors.muted} strokeWidth={2} />
              <RNText style={tx('600', 12, t.colors.muted)}>{learnedSkillLabel(l)}</RNText>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
