import { View, Text as RNText } from 'react-native';
import { Icon } from '../../components/Icon';
import { formatDeadline } from '../../components/DateTimeSheet';
import { tx } from '../../components/primitives';
import { HUNT_WINDOWS } from '../../lib/hunt';
import { WHEN_OPTIONS, dueFor } from '../../lib/taskBrief';
import { WHEN_ICONS } from './constants';
import type { CtxG } from './useAiPostChrome';

export function renderWhenStep(s: CtxG) {
  const { t, whenKey, setWhenKey, customDue, whenAuto, setShowDate, opts, changeOptions, heading, whenRow, hunt } = s;
  if (hunt) {
    return (
      <>
        {heading('Find it within', 'People can send finds until then.')}
        <View style={{ marginTop: 20, rowGap: 10 }}>
          <View
            pointerEvents="none"
            style={{ position: 'absolute', left: 34, top: 34, bottom: 34, width: 3, borderRadius: 2, backgroundColor: t.colors.line }}
          />
          {HUNT_WINDOWS.map((w, i) =>
            whenRow(
              w.key,
              i,
              hunt.window === w.key,
              () => changeOptions({ ...opts, hunt: { ...hunt, window: w.key } }),
              w.key === '2h' ? 'bolt' : w.key === 'today' ? WHEN_ICONS.today : 'calendar',
              w.label,
              w.key === 'today' ? 'Until midnight tonight' : 'From when you post',
            ),
          )}
        </View>
      </>
    );
  }

  return (
    <>
      {heading('Close this task by', 'Workers see this date. The task stays open after it.')}
      {whenAuto !== null && whenKey === whenAuto ? (
        <RNText style={tx('600', 12, t.colors.accentDeep, { marginTop: 12 })} accessibilityLiveRegion="polite">
          From what you wrote
        </RNText>
      ) : null}
      <View style={{ marginTop: whenAuto !== null && whenKey === whenAuto ? 8 : 20, rowGap: 10 }}>
        {/* No fixed date first (the default, owner 25 Nov), then the dates soonest first, with a line joining them. */}
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 34, top: 34, bottom: 34, width: 3, borderRadius: 2, backgroundColor: t.colors.line }}
        />
        {whenRow(
          'open',
          0,
          whenKey === 'open',
          () => setWhenKey('open'),
          'calendar',
          'No fixed date',
          'An open task: it stays open until you pick someone',
          false,
          true,
          'Recommended',
        )}
        {WHEN_OPTIONS.map((o, i) =>
          whenRow(
            o.key,
            i + 1,
            whenKey === o.key,
            () => setWhenKey(o.key),
            WHEN_ICONS[o.key],
            o.key === 'now' ? 'Right now' : o.key === '2days' ? 'In 2 days' : o.label,
            o.key === 'now' ? 'Within 2 hours, marked urgent' : `By ${formatDeadline(dueFor(o.key))}`,
            o.key === 'now',
          ),
        )}
        {whenRow(
          'custom',
          WHEN_OPTIONS.length + 1,
          whenKey === 'custom',
          () => setShowDate(true),
          'calendarCheck',
          'Pick a date and time',
          whenKey === 'custom' && customDue ? `By ${formatDeadline(customDue)}` : 'Choose the day and the hour',
          false,
          true,
        )}
      </View>
      {whenKey === 'now' ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, backgroundColor: t.colors.signalSoft, borderRadius: 12, padding: 11 }}>
          <Icon name="bolt" size={15} color={t.colors.signalDeep} />
          <RNText style={tx('600', 12, t.colors.signalDeep, { flex: 1, lineHeight: 17 })}>
            Marked urgent, so workers nearby see it first.
          </RNText>
        </View>
      ) : null}
    </>
  );
}
