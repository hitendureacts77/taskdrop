import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, Share, Text as RNText, View } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { ConfirmDialog, Field, LoadFailed, PrimaryButton, Shimmer, TopBar } from '../components/kit';
import { KeyboardScrollView } from '../components/KeyboardScrollView';
import { ConsentSetting } from '../components/ConsentBanner';
import { GuestScreen } from '../components/GuestBits';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { useMoneyMode } from '../lib/useMoneyMode';
import { useLayout } from '../lib/layout';
import { messageOf } from '../lib/errors';
import type { Consents } from '../lib/privacyNotice';
import { myConsents, myDataCopy, myNominee, removePayoutDetails, setMyNominee, type Nominee } from '../data/privacy';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** The website saves a file; a phone opens its share sheet, which can save it, mail it or send it. */
async function handOver(data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2);
  if (Platform.OS !== 'web') {
    await Share.share({ title: 'My TaskDrop data', message: text });
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'my-taskdrop-data.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Account & settings, Privacy & data: what the person agreed to and how to take it back, a copy of their data, and who may
 * act for them (DPDP Act: withdraw, access, correct, erase, nominate). Data layer: data/privacy.ts, migration 442.
 */
export function PrivacyDataScreen() {
  const t = useTheme();
  const { back, go } = useNav();
  const { guest } = useAuth();
  const { flash } = useActions();
  const { mode, loaded: moneyLoaded, refresh } = useMoneyMode();
  const { desktop: desk, scale } = useLayout();
  const [loaded, setLoaded] = useState<{ consents: Consents; nominee: Nominee | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'copy' | 'payout' | 'nominee' | null>(null);
  const [form, setForm] = useState({ name: '', contact: '', relation: '' });

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [consents, nominee] = await Promise.all([myConsents(), myNominee()]);
      setLoaded({ consents, nominee });
      setForm({ name: nominee?.name ?? '', contact: nominee?.contact ?? '', relation: nominee?.relation ?? '' });
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!guest) void load();
  }, [guest, load]);

  if (guest) {
    return (
      <GuestScreen title="Privacy & data" reason="chat" icon="shield" heading="Your data needs an account" body="See and manage your data once your account is made." />
    );
  }

  const run = async (what: 'copy' | 'payout' | 'nominee', job: () => Promise<void>, failedWords: string) => {
    if (busy) return;
    setBusy(what);
    try {
      await job();
    } catch (e) {
      flash(messageOf(e, failedWords));
    } finally {
      setBusy(null);
    }
  };

  const saveNominee = (n: Nominee | null) =>
    run(
      'nominee',
      async () => {
        await setMyNominee(n);
        setLoaded((cur) => (cur ? { ...cur, nominee: n } : cur));
        if (!n) setForm({ name: '', contact: '', relation: '' });
        flash(n ? 'Nominee saved' : 'Nominee removed');
      },
      'Could not save that',
    );

  const card = { ...cardSurface(t, 16), padding: desk ? 20 : 15, marginTop: 14 } as const;
  const heading = (text: string, note?: string) => (
    <>
      <RNText accessibilityRole="header" style={tx('800', 15, t.colors.ink)}>{text}</RNText>
      {note ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>{note}</RNText> : null}
    </>
  );
  const row = (title: string, note: string | null, action: { label: string; onPress: () => void } | null, first = false): ReactNode => (
    <View
      key={title}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.line }}
    >
      <View style={{ flex: 1 }}>
        <RNText style={tx('600', 14, t.colors.ink)}>{title}</RNText>
        {note ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2, lineHeight: 17 })}>{note}</RNText> : null}
      </View>
      {action ? (
        <Pressable onPress={action.onPress} disabled={busy !== null} accessibilityRole="button" accessibilityLabel={`${action.label}: ${title}`} style={{ minHeight: 44, justifyContent: 'center' }}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{action.label}</RNText>
        </Pressable>
      ) : null}
    </View>
  );

  const payee = mode?.payee ?? null;
  const signup = loaded?.consents.signup;
  const openPhone = () => void Linking.openSettings().catch(() => flash('Open your phone’s settings to change this'));
  const nameOk = form.name.trim().length >= 2 && form.contact.trim().length >= 5;

  let body: ReactNode;
  if (!loaded) {
    body = failed ? <LoadFailed onRetry={() => void load()} /> : [0, 1, 2].map((i) => <Shimmer key={i} height={150} style={{ marginTop: 14 }} />);
  } else {
    body = (
      <>
        <View style={card}>
          {heading('What you agreed to')}
          {row(
            'Account and tasks',
            signup?.choice === 'agreed' ? `Agreed on ${day(signup.at)}. TaskDrop cannot run without this: to withdraw it, delete your account.` : 'Needed to use TaskDrop',
            { label: 'Delete account', onPress: () => go('account', { tab: 1 }) },
            true,
          )}
          {row(
            'Payout details',
            mode ? (payee ? (payee.hint ?? 'Saved') : 'None saved') : moneyLoaded ? 'Couldn’t check this' : 'Checking…',
            mode ? (payee ? { label: 'Remove', onPress: () => setAsking(true) } : null) : moneyLoaded ? { label: 'Try again', onPress: () => void refresh() } : null,
          )}
          {Platform.OS === 'web'
            ? row('Location', 'Change this in your browser’s settings for this site', null)
            : row('Location', 'Used only while the app is open', { label: 'Phone settings', onPress: openPhone })}
          {row('Notifications', null, { label: 'Change', onPress: () => go('notificationSettings') })}
        </View>
        <ConsentSetting style={card} />
        <View style={card}>
          {heading('Your data')}
          {row(
            'Download my data',
            'Your profile, tasks, offers, messages, payments and choices',
            { label: busy === 'copy' ? 'Preparing…' : 'Download', onPress: () => void run('copy', async () => handOver(await myDataCopy()), 'Could not prepare your data. Please try again.') },
            true,
          )}
          {row('Correct my data', 'Name, photo, bio, skills and languages', { label: 'Edit', onPress: () => go('profileEdit') })}
          {row('Ask about my data', 'If we do not settle a complaint, you can go to the Data Protection Board of India.', { label: 'Contact us', onPress: () => go('contact') })}
        </View>
        <View style={card}>
          {heading('Nominate someone', 'They can act on your data if you die or cannot act yourself. Tell them first: we keep their name and contact only for this.')}
          <Field label="Their name" value={form.name} onChangeText={(name) => setForm((f) => ({ ...f, name }))} maxLength={80} style={{ marginTop: 14 }} />
          <Field label="Their phone or email" value={form.contact} onChangeText={(contact) => setForm((f) => ({ ...f, contact }))} maxLength={120} autoCapitalize="none" style={{ marginTop: 14 }} />
          <Field label="How you know them (optional)" value={form.relation} onChangeText={(relation) => setForm((f) => ({ ...f, relation }))} maxLength={40} style={{ marginTop: 14 }} />
          <PrimaryButton
            label="Save nominee"
            busy={busy === 'nominee'}
            disabled={!nameOk}
            onPress={() => void saveNominee({ name: form.name.trim(), contact: form.contact.trim(), relation: form.relation.trim() || null })}
            style={{ marginTop: 16, ...(desk ? { alignSelf: 'flex-start' as const, minWidth: 160 } : null) }}
          />
          {loaded.nominee ? (
            <Pressable onPress={() => void saveNominee(null)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', alignSelf: desk ? 'flex-start' : 'center' }}>
              <RNText style={tx('700', 13, t.colors.signalDeep)}>Remove nominee</RNText>
            </Pressable>
          ) : null}
        </View>
      </>
    );
  }

  return (
    <Screen padded={false}>
      <TopBar title="Privacy & data" onBack={back} />
      <KeyboardScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
        {desk ? <View style={{ maxWidth: 720 / scale }}>{body}</View> : body}
      </KeyboardScrollView>
      <ConfirmDialog
        visible={asking}
        danger
        busy={busy === 'payout'}
        icon="close"
        title="Remove your payout details?"
        message="We cannot pay you until you add them again. For safety this works only within 15 minutes of signing in."
        confirmLabel="Remove details"
        cancelLabel="Keep them"
        onCancel={() => setAsking(false)}
        onConfirm={() =>
          void run(
            'payout',
            async () => {
              try {
                await removePayoutDetails();
                flash('Payout details removed');
                await refresh();
              } finally {
                setAsking(false);
              }
            },
            'Could not remove your details. Nothing was changed. Please try again.',
          )
        }
      />
    </Screen>
  );
}
