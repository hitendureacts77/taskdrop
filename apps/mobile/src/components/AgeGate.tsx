import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import { MIN_SIGNUP_AGE, parseBirthDate } from '@taskdrop/rules';
import { Screen } from './ui';
import { Icon } from './Icon';
import { PrimaryButton } from './kit';
import { tx } from './primitives';
import { desktopUi } from '../theme';
import { BirthDateField, EMPTY_BIRTH_DATE, type BirthDateParts } from './BirthDateField';
import { DesktopAuthFrame } from './DesktopAuthFrame';
import { DesktopSetupPanel, useDeskMainButton, useDeskPx } from './DesktopSetupPanel';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, type ScreenName } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import { useLayout } from '../lib/layout';
import { useGuestSheetOpen } from './UsernameGate';
import { ageLock, ageStatus, onAgeStatus, recordBirthDate, type AgeStatus } from '../data/age';

// The way in, and pages anyone may read. AccessScreen asks new phone sign-ups
// itself, before an account exists, so the gate stays out of its way.
const OPEN: ScreenName[] = ['splash', 'welcome', 'signup', 'copyright', 'terms', 'privacy', 'support', 'refunds', 'shipping', 'contact-us'];

/**
 * Nobody signed in reaches the app until their account has answered the age
 * check (migration 082). Google sign-ups and accounts made before the check
 * existed meet it here, once; phone sign-ups have already answered on
 * AccessScreen. If the server cannot be asked, the app opens and the check is
 * tried again on the next screen -- the server still refuses to finish setup
 * without it.
 */
export function AgeGate({ children }: { children: React.ReactNode }) {
  const { userId, signOut } = useAuth();
  const { screen, reset } = useNav();
  const { desktop } = useLayout();
  const sheetOpen = useGuestSheetOpen();
  const [status, setStatus] = useState<AgeStatus | 'loading' | 'unreachable'>('loading');
  const [turnedAway, setTurnedAway] = useState(false);
  // This device has seen an under-age answer (lib/ageLock.ts): no date field, only the refusal.
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let live = true;
    void ageLock.isLocked().then((l) => live && setLocked(l));
    return () => {
      live = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    return onAgeStatus((id, s) => {
      if (id === userId) setStatus(s);
    });
  }, [userId]);

  const retry = status === 'unreachable' ? screen : null;
  useEffect(() => {
    if (!userId) return;
    let live = true;
    if (status !== 'unreachable') setStatus('loading');
    // A pass is final. A slow answer that left before AccessScreen recorded the
    // birth date must not undo the pass it announced meanwhile.
    ageStatus(userId)
      .then((s) => live && setStatus((prev) => (prev === 'ok' ? 'ok' : s)))
      .catch(() => live && setStatus((prev) => (prev === 'ok' ? 'ok' : 'unreachable')));
    return () => {
      live = false;
    };
    // `retry` re-asks on each new screen only while the server was unreachable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, retry]);

  const frame = (node: React.ReactNode) => (desktop ? <DesktopAuthFrame>{node}</DesktopAuthFrame> : node);

  // Open the public Support page first, then sign out: SessionWatch leaves a signed-out person on it.
  const toSupport = async (everywhere: boolean) => {
    reset('support');
    await signOut({ everywhere }).catch(() => {});
    setTurnedAway(false);
  };

  // Signing out is left to the OK tap: a sign-out sends the app back to the
  // splash (SessionWatch), which would take this message away before it is read.
  if (turnedAway) {
    return frame(
      <TurnedAway
        onDone={async () => {
          // A refused account stays signed in nowhere.
          await signOut({ everywhere: true }).catch(() => {});
          setTurnedAway(false);
          reset('welcome');
        }}
        onSupport={() => toSupport(true)}
      />,
    );
  }
  if (!userId || OPEN.includes(screen) || status === 'ok' || status === 'unreachable') return <>{children}</>;
  // The guest's post sheet (review A2) signs in over the task, like the sign-in page above: replacing the page while
  // the check loads, or before the sheet has sent the new account's birth date, would close it mid-way. The sheet
  // asks this check itself before posting, and an account that still has to answer meets the question once it closes.
  if ((status === 'loading' || status === 'needed') && sheetOpen) return <>{children}</>;
  if (status === 'loading') return <Screen padded={false}>{null}</Screen>;
  if (locked) {
    return frame(<AgeLocked actionLabel="Sign out" onAction={() => signOut()} onSupport={() => toSupport(false)} />);
  }

  return frame(
    <AgeCheck
      onPassed={() => setStatus('ok')}
      onTurnedAway={async () => setTurnedAway(true)}
      onLocked={() => setLocked(true)}
      onSignOut={() => void signOut()}
    />,
  );
}

/** "When were you born?" for an account that exists but has not answered. */
function AgeCheck({
  onPassed,
  onTurnedAway,
  onLocked,
  onSignOut,
}: {
  onPassed: () => void;
  onTurnedAway: () => Promise<void>;
  onLocked: () => void;
  onSignOut: () => void;
}) {
  const t = useTheme();
  const { flash } = useActions();
  const [dob, setDob] = useState<BirthDateParts>(EMPTY_BIRTH_DATE);
  const [busy, setBusy] = useState(false);
  const birth = parseBirthDate(dob.day, dob.month, dob.year);
  const { desktop } = useLayout();
  const u = useDeskPx();
  const deskBtn = useDeskMainButton();

  const submit = async () => {
    if (!birth) return flash('Enter a real date of birth');
    setBusy(true);
    try {
      // The lock may have been read after this form opened: a locked device never sends a date.
      if (await ageLock.isLocked()) return onLocked();
      if ((await recordBirthDate(birth)) === 'ok') onPassed();
      else await onTurnedAway();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not save that');
    } finally {
      setBusy(false);
    }
  };

  // Desktop (task 1.27): the frame's plain 440 px column, centred, one 48 px Continue, Sign out as a text button.
  if (desktop) {
    return (
      <Screen padded={false}>
        <DesktopSetupPanel
          bare
          actions={
            <>
              <PrimaryButton label="Continue" onPress={() => void submit()} busy={busy} disabled={!birth} style={deskBtn} />
              <Pressable onPress={onSignOut} accessibilityRole="button" style={{ height: u(44), alignItems: 'center', justifyContent: 'center' }}>
                <RNText style={tx('700', u(15), t.colors.muted)}>Sign out</RNText>
              </Pressable>
            </>
          }
        >
          <RNText accessibilityRole="header" style={tx('800', u(32), t.colors.ink, { letterSpacing: -u(0.7), lineHeight: u(38) })}>When were you born?</RNText>
          <RNText style={tx('400', u(15), t.colors.muted, { marginTop: u(8), lineHeight: u(22) })}>
            We ask everyone on TaskDrop, once. It stays private and is never shown on your profile.
          </RNText>
          <View style={{ marginTop: u(24) }}>
            <BirthDateField value={dob} onChange={setDob} onSubmit={() => void submit()} autoFocus />
          </View>
        </DesktopSetupPanel>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 22, paddingTop: 48 }} keyboardShouldPersistTaps="handled">
        <View
          style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="shield" size={24} color={t.colors.accentDeep} />
        </View>
        <RNText style={tx('800', 28, t.colors.ink, { letterSpacing: -1, marginTop: 18 })}>When were you born?</RNText>
        <RNText style={tx('400', 14, t.colors.muted, { marginTop: 10, lineHeight: 21 })}>
          We ask everyone on TaskDrop, once. It stays private and is never shown on your profile.
        </RNText>
        <View style={{ marginTop: 26 }}>
          <BirthDateField value={dob} onChange={setDob} onSubmit={() => void submit()} autoFocus />
        </View>
        <PrimaryButton
          label="Continue"
          onPress={() => void submit()}
          busy={busy}
          disabled={!birth}
          style={{ marginTop: 26, borderRadius: 999 }}
        />
        <View style={{ flex: 1 }} />
        <Pressable onPress={onSignOut} style={{ alignSelf: 'center', paddingVertical: 14 }} accessibilityRole="button">
          <RNText style={tx('700', 13, t.colors.muted)}>Sign out</RNText>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

/**
 * Shown to someone the age check turned away. It says plainly that TaskDrop is
 * for adults (owner, 2026-10-30) and stays until OK is tapped.
 */
export function TurnedAway({ onDone, onSupport }: { onDone: () => unknown; onSupport: () => unknown }) {
  return <AgeLocked actionLabel="OK" onAction={onDone} onSupport={onSupport} />;
}

/**
 * The refusal, and the only thing a locked device shows where a birth date would be asked (owner,
 * 3 Dec 2026, the way Instagram/Facebook do it). There is no date field: a mistake is put right by
 * support after an age check, never by typing another date.
 */
export function AgeLocked({
  actionLabel,
  onAction,
  onSupport,
  onFixed,
}: {
  actionLabel: string;
  onAction: () => unknown;
  onSupport: () => unknown;
  /** Signing up on a locked device: go on without a date, because support corrected it (migration 335). */
  onFixed?: () => Promise<void>;
}) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  // Desktop (task 1.27): the 32 px title and the 48 px button of the sign-in column.
  const { desktop } = useLayout();
  const u = useDeskPx();
  const deskBtn = useDeskMainButton();
  return (
    <Screen padded={false}>
      <View style={{ flex: 1, padding: 22, justifyContent: 'center', ...(desktop ? { width: '100%', maxWidth: u(desktopUi.formMaxWidth) + 44, alignSelf: 'center' } : null) }}>
        <View
          style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: t.colors.signalSoft, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="shield" size={24} color={t.colors.signalDeep} />
        </View>
        <RNText style={tx('800', desktop ? u(32) : 28, t.colors.ink, { letterSpacing: -1, lineHeight: desktop ? u(38) : 33, marginTop: 18 })}>
          {desktop ? 'TaskDrop is for adults only.' : 'TaskDrop is for\nadults only.'}
        </RNText>
        <RNText style={tx('400', 14, t.colors.muted, { marginTop: 12, lineHeight: 21 })}>
          You need to be {MIN_SIGNUP_AGE} or older to use TaskDrop.
        </RNText>
        <PrimaryButton
          label={actionLabel}
          busy={busy}
          onPress={() => {
            void (async () => {
              setBusy(true);
              try {
                await onAction();
              } finally {
                setBusy(false);
              }
            })();
          }}
          tone="quiet"
          style={desktop ? { ...deskBtn, marginTop: u(28) } : { marginTop: 28, borderRadius: 999 }}
        />
        <Pressable
          onPress={() => void onSupport()}
          accessibilityRole="link"
          accessibilityLabel="Think this is a mistake? Contact support"
          style={{ alignSelf: 'center', paddingVertical: 14, marginTop: 6 }}
        >
          <RNText style={tx('400', 13, t.colors.muted)}>
            Think this is a mistake? <RNText style={tx('700', 13, t.colors.accentDeep)}>Contact support</RNText>
          </RNText>
        </Pressable>
        {onFixed ? (
          <Pressable
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void onFixed().finally(() => setBusy(false));
            }}
            accessibilityRole="button"
            accessibilityLabel="Support fixed my birth date"
            style={{ alignSelf: 'center', paddingVertical: 14, opacity: busy ? 0.5 : 1 }}
          >
            <RNText style={tx('700', 13, t.colors.accentDeep)}>Support fixed my birth date</RNText>
          </Pressable>
        ) : null}
      </View>
    </Screen>
  );
}
