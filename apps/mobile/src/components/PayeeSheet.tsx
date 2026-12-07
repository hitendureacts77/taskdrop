import { useState } from 'react';
import { Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useMoneyMode } from '../lib/useMoneyMode';
import { CHANGE_PAYEE_LINE, payeeCard } from '../lib/moneyText';
import { BottomSheet, PrimaryButton } from './kit';
import { GetPaidSheet } from './GetPaidSheet';
import { tx } from './primitives';

/** "Bank or UPI" from the account menu and Profile: where this person's earnings go, and the way to add or change it. */
export function PayeeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const { mode, refresh } = useMoneyMode();
  const [form, setForm] = useState(false);
  const payee = mode?.payee ?? null;
  // With no answer from the server their details are unknown, not missing: ask again, change nothing.
  const card = mode ? payeeCard(payee) : { title: 'Bank or UPI', body: 'Couldn’t check your bank or UPI.', action: 'Try again' };
  const action = card ? card.action : 'Change details';

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        title={card ? card.title : 'Get paid is set up'}
        subtitle={card ? undefined : (payee?.hint ?? undefined)}
        footer={
          action ? (
            <PrimaryButton
              label={action}
              onPress={() => {
                if (!mode) return void refresh();
                onClose();
                setForm(true);
              }}
            />
          ) : undefined
        }
      >
        <RNText style={tx('500', 14, t.colors.ink, { lineHeight: 20 })}>{card ? card.body : CHANGE_PAYEE_LINE}</RNText>
      </BottomSheet>
      {/* Mounted only while open: nothing typed outlives the sheet. */}
      {form ? <GetPaidSheet visible onClose={() => setForm(false)} onDone={() => void refresh()} /> : null}
    </>
  );
}
