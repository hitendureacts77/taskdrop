import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, ActivityIndicator } from 'react-native';
import { parseBirthDate } from '@taskdrop/rules';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { Field, PrimaryButton } from '../components/kit';
import { BirthDateField, EMPTY_BIRTH_DATE, type BirthDateParts } from '../components/BirthDateField';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { releaseAccountHold, runPendingAfterSignIn } from '../lib/guest';
import { ageStatus, recordBirthDate } from '../data/age';
import { saveIntroSeen } from '../lib/intro';
import { walkSeenKey } from '../lib/walkthrough';
import { setNewHereCard } from '../lib/newHereCard';
import { ownerMatches, resumable } from '../lib/postWizard';
import { loadWizard } from '../lib/postWizardStore';
import { getProfile, updateProfile } from '../data/api';
import { applyReferralCode, updateProfileExtras } from '../data/extras';
import { UsernameField, useUsernameCheck } from '../components/UsernameField';
import { cleanUsername } from '../lib/username';
import { isPlaceholderName, neighbourName } from '../lib/placeholderName';
import { ActionBar, FormPage } from '../components/FormPage';
import { DesktopSetupPanel, useDeskMainButton } from '../components/DesktopSetupPanel';
import { useLayout } from '../lib/layout';
import { intentForSide, loadDemoSide } from '../lib/demoSide';

// "Why you earn" is no longer asked here (owner, 28 Nov: nice, but not needed first): it is an optional question in
// Start earning (WorkerSetupScreen).
type Intent = 'post' | 'earn' | 'both';

/**
 * First run, one step (plan 1.33): "About you": name, a public @username made from the name, birth date (only while
 * the server does not have it yet) and an optional referral code behind a link. Continue saves it and finishes setup.
 * Hire or earn is no longer asked here: it was picked before sign-in (lib/demoSide) and is saved as the intent.
 */
export function OnboardingScreen() {
  const t = useTheme();
  const { desktop } = useLayout();
  // Desktop (task 1.27): one 48 px main button, full width at the foot of the 440 px panel.
  const deskBtn = useDeskMainButton();
  const mainStyle = desktop ? deskBtn : undefined;
  const { reset, back, go, params } = useNav();
  const { setMode } = useMode();
  const { flash, celebrate } = useActions();
  const { userId, signOut } = useAuth();
  // From guest mode only the username is asked now; the rest is offered at a later sign-in (decision 21). The
  // username is compulsory for every account (decision 51, plan 1.18).
  const quick = Boolean(params.quick);
  // A guest who backs out of the quick finish gets their open sheet back.
  useEffect(() => (quick ? releaseAccountHold : undefined), [quick]);
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  // Typing in the username box stops it following the name; a username already on the profile is kept too.
  const [nameTouched, setNameTouched] = useState(false);
  // The birth date is asked here only when the server does not have it yet (it is normally taken at sign-up).
  const [dobNeeded, setDobNeeded] = useState(false);
  const [dob, setDob] = useState<BirthDateParts>(EMPTY_BIRTH_DATE);
  const birth = parseBirthDate(dob.day, dob.month, dob.year);
  const [username, setUsername] = useState('');
  const [intent, setIntent] = useState<Intent>('both');
  const [name, setName] = useState('');
  useEffect(() => {
    // The quick finish fills no form: it has its own read below.
    if (!userId || quick) return;
    void Promise.all([getProfile(userId), loadDemoSide()]).then(([p, side]) => {
      // The pick made before sign-in wins; an intent already on the profile is kept when nothing was picked.
      if (side) setIntent(intentForSide(side));
      if (!p) return;
      // A phone account's placeholder name, or an email (an Apple "Hide my email" relay), is not a name to offer.
      setName(
        isPlaceholderName(p.display_name) ? '' : (p.display_name ?? ''),
      );
      setUsername(p.username ?? '');
      if (p.username) setNameTouched(true);
      if (!side && (p.intent === 'post' || p.intent === 'earn' || p.intent === 'both')) setIntent(p.intent as Intent);
    });
    void ageStatus(userId).then((a) => setDobNeeded(a === 'needed')).catch(() => {});
  }, [userId, quick]);

  const check = useUsernameCheck(username);

  // The username follows the name ("Lakshmi R" gives lakshmi_r) until the person types in the username box.
  useEffect(() => {
    if (quick || nameTouched) return;
    setUsername(cleanUsername(name.trim().replace(/\s+/g, '_')));
  }, [name, nameTouched, quick]);

  // The name, the username and (only if the server has none yet) the birth date. The 18+ check is the server's.
  const saveAbout = async () => {
    if (!userId) return;
    if (dobNeeded) {
      if (!birth) throw new Error('Enter a real date of birth');
      if ((await recordBirthDate(birth)) !== 'ok') {
        await signOut().catch(() => {});
        throw new Error('TaskDrop is for people 18 and older');
      }
      setDobNeeded(false);
    }
    await updateProfileExtras(userId, { username });
    await updateProfile(userId, { displayName: name.trim() });
  };

  // Guest's quick finish: a made-up display name (which can hold the phone's digits) becomes a neighbourly one.
  // Not marked onboarded, so the full setup is offered later. Pops setup and the sign-in page, back to the screen
  // the guest was on, then finishes what they were doing. Runs once; a failed save throws and may be tried again.
  const quickDone = useRef(false);
  const finishQuick = async (handle: string) => {
    if (!userId || quickDone.current) return;
    quickDone.current = true;
    try {
      const p = await getProfile(userId);
      if (isPlaceholderName(p?.display_name)) await updateProfile(userId, { displayName: neighbourName(handle) });
    } catch (e) {
      quickDone.current = false;
      throw e;
    }
    back();
    back();
    runPendingAfterSignIn();
  };

  // What the quick finish shows: a spinner while it reads and saves, the username box when the account has none,
  // or "Try again".
  const [quickView, setQuickView] = useState<'wait' | 'ask' | 'retry'>('wait');
  // An account that already has a username has nothing to answer: it finishes straight away.
  const openQuick = async () => {
    if (!userId) return;
    setQuickView('wait');
    try {
      const p = await getProfile(userId);
      if (p?.username) await finishQuick(p.username);
      else setQuickView('ask');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Something went wrong');
      setQuickView('retry');
    }
  };
  useEffect(() => {
    if (quick) void openQuick();
    // Once per account: openQuick is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, quick]);

  const saveUsernameAndFinish = async () => {
    if (!userId) return;
    setBusy(true);
    try {
      await updateProfileExtras(userId, { username });
      await finishQuick(username);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  // The one Continue: saves the about-you answers and the intent, applies a typed referral code, and marks setup done.
  // Setup does not open the full-screen story any more (review fix A4): it is marked seen, and Hire Home shows a small
  // card. Skills are not asked here; workers add them later in Profile or Start earning.
  const finish = async () => {
    if (!userId) return;
    setBusy(true);
    try {
      await saveAbout();
      await updateProfileExtras(userId, { intent });
      if (code.trim()) {
        await applyReferralCode(code.trim());
        // Applied: a retry after a later failure must not send it again.
        setCode('');
      }
      await updateProfile(userId, { onboarded: true });
      await saveIntroSeen(walkSeenKey({ userId, guest: false }));
      await setNewHereCard(userId, 'show');
      setMode(intent === 'earn' ? 'worker' : 'poster');
      reset('home');
      celebrate('Welcome to TaskDrop');
      // "Post my request" was pressed as a guest just before this account was made (a new Google
      // account lands here after the reload): back to that post, on Review, with everything put back.
      const kept = await loadWizard();
      if (kept && resumable(kept) && ownerMatches(kept, userId)) go('aiPost', { resume: true });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not finish setup');
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode = null;
  let footer: React.ReactNode = null;

  if (!quick) {
    body = (
      <>
        <RNText style={tx('800', 26, t.colors.ink, { letterSpacing: -0.7 })}>About you</RNText>
        <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, lineHeight: 21 })}>Shown on your offers and posts.</RNText>
        <Field label="Your name" value={name} onChangeText={setName} maxLength={40} style={{ marginTop: 20 }} placeholder="Your name" autoFocus />
        <UsernameField
          value={username}
          onChangeText={(v) => {
            setNameTouched(true);
            setUsername(v);
          }}
          check={check}
          autoFocus={false}
          freeLabel="Free"
          style={{ marginTop: 16 }}
        />
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>Made from your name. Change it now or later.</RNText>
        {dobNeeded ? (
          <>
            <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 18 })}>DATE OF BIRTH</RNText>
            <View style={{ marginTop: 8 }}>
              <BirthDateField value={dob} onChange={setDob} />
            </View>
          </>
        ) : null}
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: dobNeeded ? 8 : 18 })}>
          Date of birth{dobNeeded ? '' : ': saved'}. 18 or older only. We never show your birth date.
        </RNText>
        {showCode ? (
          <Field
            label="Referral code"
            value={code}
            onChangeText={(v) => setCode(v.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 12))}
            autoCapitalize="characters"
            placeholder="E.g. 7F3A9C21"
            style={{ marginTop: 18 }}
            left={<Icon name="gift" size={17} color={t.colors.muted} />}
          />
        ) : (
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 18, paddingVertical: 6 }}>
            <RNText style={tx('400', 13, t.colors.muted)}>Have a referral code?</RNText>
            <Pressable onPress={() => setShowCode(true)} accessibilityRole="button" accessibilityLabel="Add a referral code" hitSlop={8}>
              <RNText style={tx('700', 13, t.colors.accentDeep)}>Add it</RNText>
            </Pressable>
          </View>
        )}
      </>
    );
    footer = (
      <PrimaryButton
        label="Continue"
        busy={busy}
        disabled={!name.trim() || !check.ok || check.free === false || (dobNeeded && !birth)}
        onPress={() => void finish()}
        style={mainStyle}
      />
    );
  }

  // The quick finish: only the username, in its own plain view.
  if (quick && quickView === 'ask') {
    body = (
      <>
        <RNText style={tx('800', 26, t.colors.ink, { letterSpacing: -0.7 })}>Pick a username</RNText>
        <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, lineHeight: 21 })}>
          This is how people find you on TaskDrop.
        </RNText>
        <UsernameField value={username} onChangeText={setUsername} check={check} style={{ marginTop: 20 }} />
      </>
    );
    footer = (
      <PrimaryButton
        label="Continue"
        busy={busy}
        disabled={!check.ok || check.free === false}
        onPress={() => void saveUsernameAndFinish()}
        style={mainStyle}
      />
    );
  }

  // The quick finish with nothing to ask: no form, only the wait or a way to try again.
  if (quick && quickView !== 'ask') {
    body =
      quickView === 'wait' ? (
        <ActivityIndicator color={t.colors.accent} style={{ marginTop: 40 }} accessibilityLabel="Finishing your account" />
      ) : (
        <>
          <RNText style={tx('800', 26, t.colors.ink, { letterSpacing: -0.7 })}>Could not finish setup</RNText>
          <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, lineHeight: 21 })}>Check your connection and try again.</RNText>
        </>
      );
    footer = quickView === 'retry' ? <PrimaryButton label="Try again" onPress={() => void openQuick()} style={mainStyle} /> : null;
  }

  // Desktop (task 1.27): one 440 px column on a card, centred, with "Step 1 of 2", Back and the bar at its top.
  if (desktop) {
    return (
      <Screen padded={false}>
        <DesktopSetupPanel actions={footer}>
          {body}
        </DesktopSetupPanel>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      {quick ? (
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
          <RNText style={tx('600', 13, t.colors.muted)}>{quickView === 'ask' ? 'Username' : ''}</RNText>
        </View>
      ) : null}
      <FormPage
        phoneActions="pinned"
        scrollProps={{ style: { flex: 1 }, contentContainerStyle: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 20 }, keyboardShouldPersistTaps: 'handled' }}
        actions={
          <ActionBar>
            <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>{footer}</View>
          </ActionBar>
        }
      >
        {body}
      </FormPage>
    </Screen>
  );
}
