import { useEffect, useState } from 'react';
import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useFocusTick } from '../providers/NavProvider';
import { getTaskHold, moneySettle, type TaskHold } from '../data/api';
import { useMoneyMode } from '../lib/useMoneyMode';
import { holdLine, paymentsOff } from '../lib/moneyText';
import { Pressy, tx } from './primitives';
import { formatINR } from './ui';
import { GetPaidSheet } from './GetPaidSheet';

const ASKED = new Set(['release_asked', 'refund_asked', 'split_asked']);

/**
 * One line saying where this task's money is (waiting, held, sent, refunded). Draws nothing when the task has
 * no hold, or when the read fails.
 */
export function HoldLine({ taskId, onlyStuck = false }: { taskId: string; /** Only the 'taking longer' line: the page already says where the money is (a progress or report card). */ onlyStuck?: boolean }) {
  const t = useTheme();
  const { mode, refresh } = useMoneyMode();
  const [getPaid, setGetPaid] = useState(false);
  const focusTick = useFocusTick();
  const [hold, setHold] = useState<TaskHold | null>(null);

  useEffect(() => {
    let alive = true;
    void getTaskHold(taskId)
      .then((h) => {
        if (!alive) return;
        setHold(h);
        // A release or refund asked by someone else (an admin's dispute decision, the 3-day auto-approve) runs
        // now instead of waiting for the server's schedule. The server checks the hold; asking twice is harmless.
        if (h && ASKED.has(h.status)) moneySettle(taskId);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId, focusTick]);

  if (!hold) return null;
  const line = holdLine(hold.status, hold.stuck, hold.mine, { worker: formatINR(hold.release_minor), back: formatINR(hold.refund_minor) });
  if (!line) return null;
  // Hired before adding where to be paid (migration 281): the worker is asked to add it so the poster can pay.
  // M1: not while payments are off (money paused): there is nothing they could add then.
  const addPayee =
    !paymentsOff(mode) && hold.mine === 'worker' && hold.status === 'awaiting_payment' && mode?.payee?.status !== 'active' && mode?.payee?.status !== 'pending';
  // onlyStuck: the line itself only when stuck; the worker's add-UPI card still shows.
  if (onlyStuck && !hold.stuck && !addPayee) return null;
  return (
    <>
      {onlyStuck && !hold.stuck ? null : <RNText style={tx('600', 12, hold.stuck ? t.colors.signalDeep : t.colors.accentDeep, { marginTop: 10 })} accessibilityLiveRegion="polite">
        {line}
      </RNText>}
      {addPayee ? (
        <View
          style={{ marginTop: 10, backgroundColor: t.colors.accentSoft, borderRadius: 12, padding: 14 }}
        >
          <RNText style={tx('700', 14, t.colors.accentDeep)}>You're hired.</RNText>
          <RNText style={tx('400', 13, t.colors.accentDeep, { marginTop: 4, lineHeight: 19 })}>
            Add your UPI or bank so the customer can pay and you can start.
          </RNText>
          <Pressy
            onPress={() => setGetPaid(true)}
            style={{ marginTop: 10, alignSelf: 'flex-start', backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 18 }}
          >
            <RNText style={tx('700', 14, t.colors.onAccent)}>Add UPI or bank</RNText>
          </Pressy>
        </View>
      ) : null}
      <GetPaidSheet visible={getPaid} onClose={() => setGetPaid(false)} onDone={() => void refresh()} />
    </>
  );
}
