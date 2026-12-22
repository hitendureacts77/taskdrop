import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text as RNText,
  Pressable,
  TextInput,
  ActivityIndicator,
  Animated,
  Platform,
} from 'react-native';
import { Drop, Ripples } from '../components/Ripples';
import { HeroBackground } from '../components/Hero';
import { FloatCard } from '../components/BrandArt';
import { useLayout } from '../lib/layout';
import { linkTo } from '../lib/webLink';
import { goTo } from '../lib/appPrompt';
import { FRONT_DOOR_LINKS } from '../navigation/webAddress';
import { normalizeMobileInput, spacedMobile } from '../lib/phone';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { BottomSheet, ConfirmDialog, Field, PrimaryButton } from '../components/kit';
import { HitArea, tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { desktopUi, onHero } from '../theme';
import { useAppConfig } from '../components/AppGate';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { AppleSignInButton } from '../components/AppleSignInButton';
import { postSignInRoute } from '../data/api';
import { expectSetup } from '../navigation/nativeStart';
import { supabase } from '../lib/supabase';
import { signInWithUsername } from '../data/extras';
import { MIN_SIGNUP_AGE, parseBirthDate } from '@taskdrop/rules';
import { BirthDateField, EMPTY_BIRTH_DATE } from '../components/BirthDateField';
import { AgeLocked, TurnedAway } from '../components/AgeGate';
import { KeyboardScrollView, RevealWhen } from '../components/KeyboardScrollView';
import { maskedMobile } from '../lib/whatsappSignIn';
import { useSignInFlow } from '../lib/useSignInFlow';
import { phoneCodeOffered } from '../lib/phoneCodeDoor';
import { ResendLink } from '../components/ResendLink';
import { LiveStrip, liveStripShows, useLiveCounts } from '../components/LiveStrip';
import { guestDoor } from '../lib/guestAdult';
import { FROM_GUEST, clearGuestHandoff, declineAccount, guestAdult, markGuestHandoff, releaseAccountHold, runPendingAfterSignIn } from '../lib/guest';

/**
 * The way in: one screen for new and returning people alike.
 *
 * There is no "Create account" / "Sign in" fork. The number is the key: the
 * server already knows whether it has an account for it (phone-auth checks
 * before any code is made), so this screen asks as a returning member first
 * and, if the server says there is no such account, quietly asks again as a
 * new one. The person only ever sees "text me a code".
 *
 * A new person is asked when they were born before any code is texted, so
 * nobody under MIN_SIGNUP_AGE gets an account -- or a text -- at all. The
 * answer is recorded against the account once it exists (migration 082).
 *
 * Google and @username + password stay available as the two quieter ways in.
 * Hiring or earning is chosen later, in setup -- not here.
 */

const spaced = spacedMobile;

/** Desktop: the form (heading and the step's content) is centred in the panel, a little above the middle. Elsewhere it adds nothing. */
function DeskCentered({ on, top, bottom, children }: { on: boolean; top: number; bottom: number; children: React.ReactNode }) {
  // In normal flow (a box that grows to fill what the heading and footer leave), so a short window or a taller step scrolls the page.
  return on ? (
    <View style={{ flexGrow: 1, justifyContent: 'center', paddingTop: top, paddingBottom: bottom }}>{children}</View>
  ) : (
    <>{children}</>
  );
}

export function AccessScreen() {
  const t = useTheme();
  const { desktop, scale, height: layoutH } = useLayout();
  // Desktop on a short window (under 760 screen px): less air above the form so all of it fits (task 1.27).
  const short = desktop && layoutH * scale < 760;
  // Desktop only (27 Nov design D1): sizes written in screen px, turned into layout px (the page is zoomed on a desktop).
  const u = (n: number) => n / scale;
  const { go, reset, back, replace, params } = useNav();
  const { celebrate, flash } = useActions();
  const { signInWithGoogle, signInWithApple, signOut, continueAsGuest } = useAuth();
  // Opened from the "Make your account" pop-up: Not now goes back, and signing in resumes what the guest was doing.
  const fromGuest = Boolean(params[FROM_GUEST]);
  // Leaving this page any other way (the phone's Back) gives the guest's open sheet back, unless setup comes next.
  const toSetup = useRef(false);
  useEffect(() => (fromGuest ? () => { if (!toSetup.current) releaseAccountHold(); } : undefined), [fromGuest]);
  // While this page (opened from the pop-up) shows, a sign-in is the guest's own: their drafts and saves may move
  // into the account. Opened any other way, or once it has gone, they do not (B31, lib/guestHandoff.ts).
  useEffect(() => {
    if (!fromGuest) return;
    markGuestHandoff();
    return () => clearGuestHandoff();
  }, [fromGuest]);
  // Sign-in methods the admin panel has switched off are not offered (the server refuses them too, except Google).
  const { features } = useAppConfig();
  // No texted codes for people (owner, 5 Dec 2026): WhatsApp and Google; the number box is for test browsers.
  const phoneOn = phoneCodeOffered(features.signInPhone);

  const flow = useSignInFlow({
    // Signed in by code: a hiccup while choosing the next page must not say the code was wrong and leave them here.
    onSignedIn: (via) => (via === 'code' ? proceed().catch(() => reset('home')) : proceed()),
  });
  const {
    stage, setStage, phone, setPhone, otp, setOtp, devCode, dob, setDob, turnedAway, setTurnedAway, ageLocked, refusedSignedIn,
    door, busy, resendAt, phoneRef, codeRef, waInfo, waBusy, waBirth, waLast4, numberReady, complete,
    sendCode, confirmBirth, supportFixed, verify, startWa, cancelWa, openWa, editNumber,
  } = flow;
  const [googleBusy, setGoogleBusy] = useState(false);
  const [appleBusy, setAppleBusy] = useState(false);
  const [phoneFocused, setPhoneFocused] = useState(false);
  const [codeFocused, setCodeFocused] = useState(false);

  const [pwOpen, setPwOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPasswordText] = useState('');
  // What is missing when Sign in was tapped with an empty box; cleared once they type.
  const [pwMissing, setPwMissing] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  // The line under the number fills as it is typed: ten digits, ten steps.
  const fill = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fill, { toValue: phone.length / 10, duration: 160, useNativeDriver: false }).start();
  }, [phone.length, fill]);

  // Once the code is asked for, the picture shrinks so the code boxes and the Test mode code sit above the
  // phone's keyboard without scrolling (P1-1).
  const compactHero = stage !== 'number';
  // Review I2: real numbers for a rough area at the foot of the picture (phone) or on the brand half (desktop, its
  // own read). Room is kept for them while they load; when there is nothing real to show, the picture is as before.
  const live = useLiveCounts();
  const liveRoom = !desktop && !compactHero && (live === null || liveStripShows(live));
  // Review A5: look around without an account, from the top of the picture and under the code button.
  // H68: the Terms are 18+, so the first time on a device one tap says so. A device locked by an under-18 birth date
  // gets the same refusal as at sign-up.
  const [askAdult, setAskAdult] = useState(false);
  const enterAsGuest = () => {
    void continueAsGuest();
    reset('home');
  };
  const browseAsGuest = async () => {
    const way = guestDoor({ locked: ageLocked, confirmed: await guestAdult.confirmed() });
    if (way === 'refused') setTurnedAway(true);
    else if (way === 'ask') setAskAdult(true);
    else enterAsGuest();
  };

  // Where to go once a session exists. Returning people go straight in; a
  // first sign-in goes through setup.
  const proceed = async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const route = await postSignInRoute(user.id);
    if (fromGuest) {
      if (route === 'home') {
        back();
        runPendingAfterSignIn();
      } else if (route === 'username') {
        // An existing account with no username (plan 1.18): it picks one, then what the guest was doing finishes.
        toSetup.current = true;
        replace('pickUsername');
      } else {
        toSetup.current = true;
        go('setup', { quick: true });
      }
      return;
    }
    // No username (plan 1.18): Home underneath, and the gate opens over it (components/UsernameGate).
    if (route === 'home' || route === 'username') reset('home');
    else {
      expectSetup(user.id);
      go('setup');
    }
  };

  // On the web this never returns -- the page goes to Google and back, and
  // AuthProvider routes on that fresh load. Native stays here and routes itself.
  const googleSignIn = async () => {
    setGoogleBusy(true);
    try {
      await signInWithGoogle('signin');
      await proceed();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not sign in with Google';
      // Closing Google's page is a choice, not an error (same as Apple's sheet).
      if (msg !== 'Sign-in was cancelled') flash(msg);
    } finally {
      setGoogleBusy(false);
    }
  };

  const appleSignIn = async () => {
    setAppleBusy(true);
    try {
      await signInWithApple();
      await proceed();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not sign in with Apple';
      // Closing Apple's sheet is a choice, not an error.
      if (msg !== 'Sign-in was cancelled') flash(msg);
    } finally {
      setAppleBusy(false);
    }
  };

  // A ref, not pwBusy: two Enters in one frame both saw pwBusy false, and a wrong password counted twice toward the lockout.
  const pwInFlight = useRef(false);
  const passwordSignIn = async () => {
    if (pwInFlight.current) return;
    const missing = !username.trim() && !password ? 'Enter your username and password.' : !username.trim() ? 'Enter your username.' : !password ? 'Enter your password.' : null;
    setPwMissing(missing);
    if (missing) return flash(missing);
    pwInFlight.current = true;
    setPwBusy(true);
    try {
      await signInWithUsername(username, password);
      setPwOpen(false);
      celebrate('Welcome back');
      await proceed();
    } catch (e) {
      // Under the boxes, not only in a toast: the toast sits behind this sheet, so a wrong password looked like nothing happened.
      const msg = e instanceof Error && e.message ? e.message : 'Could not sign in';
      setPwMissing(msg);
      flash(msg);
    } finally {
      pwInFlight.current = false;
      setPwBusy(false);
    }
  };

  const heading =
    stage === 'number'
      ? {
          title: 'Get help, near or far.\nOr earn.',
          sub: !phoneOn
            ? 'New or returning, we’ll know.'
            : desktop
              ? 'All it takes is your mobile number. New or returning, we’ll know.'
              : 'All it takes is your mobile number. New or returning — we’ll know.',
        }
      : stage === 'whatsapp'
      ? {
          title: 'Send the message\nin WhatsApp.',
          sub: 'WhatsApp should open with the message already typed. Tap send, then tap "Yes, it\'s me" in TaskDrop\'s reply and come back here.',
        }
      : stage === 'birth'
      ? {
          title: 'Nice to meet\nyou.',
          sub: waBirth
            ? 'One last thing: when were you born? We ask everyone who joins, and it’s never shown on your profile.'
            : 'Before we text you a code: when were you born? We ask everyone who joins, and it’s never shown on your profile.',
        }
      : {
          title: door === 'signin' ? 'Good to see\nyou again.' : 'Nice to meet\nyou.',
          sub:
            door === 'signin'
              ? 'Enter the code we just texted to sign in.'
              : 'Enter the code we just texted. Your account is made the moment it matches.',
        };

  // Said where the account is made (the code button, and Google beside it), so
  // agreeing is a clear act rather than a link in a footer.
  const consent = (
    <RNText
      style={tx('400', desktop ? u(13) : 12, t.colors.muted, {
        marginTop: desktop ? u(8) : 12,
        lineHeight: desktop ? u(19) : 18,
        textAlign: 'center',
      })}
    >
      By continuing you agree to TaskDrop’s{' '}
      <RNText {...linkTo('/terms', () => go('terms'))} accessibilityRole="link" style={tx('700', desktop ? u(13) : 12, t.colors.accentDeep)}>
        Terms
      </RNText>{' '}
      and confirm you have read the{' '}
      <RNText {...linkTo('/privacy', () => go('privacy'))} accessibilityRole="link" style={tx('700', desktop ? u(13) : 12, t.colors.accentDeep)}>
        Privacy Policy
      </RNText>
      .
    </RNText>
  );

  if (turnedAway) {
    // A refused account stays signed in nowhere.
    const signOutRefused = () => signOut({ everywhere: true }).catch(() => {});
    return (
      <TurnedAway
        onDone={async () => {
          await signOutRefused();
          setTurnedAway(false);
          setStage('number');
          setPhone('');
          setDob(EMPTY_BIRTH_DATE);
        }}
        onSupport={async () => {
          setTurnedAway(false);
          setStage('number');
          setDob(EMPTY_BIRTH_DATE);
          if (!refusedSignedIn.current) return go('support');
          // Support first, then sign out: SessionWatch leaves a signed-out person on the Support page.
          reset('support');
          await signOutRefused();
        }}
      />
    );
  }
  // A locked device never shows the date field again: only the refusal, a way back and support.
  if (stage === 'birth' && ageLocked) {
    return (
      <AgeLocked
        actionLabel="Back"
        onAction={() => {
          setDob(EMPTY_BIRTH_DATE);
          if (waBirth) return cancelWa();
          setStage('number');
        }}
        onSupport={() => go('support')}
        onFixed={supportFixed}
      />
    );
  }

  // Desktop buttons (task 1.27, canvas artboard "Sign-in"): rectangles with radius 12, no glow. The main ones (WhatsApp,
  // the code button) are 48 tall like the number box; the secondary ones (Google, Username, Cancel) 44.
  const mainBtn = { borderRadius: u(desktopUi.button.lg.radius), minHeight: u(desktopUi.button.lg.height), paddingVertical: 0, paddingHorizontal: 20, shadowOpacity: 0 };
  const outlined = desktop ? { height: u(44), borderRadius: u(desktopUi.radius.button) } : { paddingVertical: 13, borderRadius: 16 };
  const waBtn = desktop ? { height: u(desktopUi.button.lg.height), borderRadius: u(desktopUi.button.lg.radius) } : { paddingVertical: 15, borderRadius: 999 };

  return (
    <Screen padded={false} style={desktop ? { backgroundColor: t.colors.surface } : undefined}>
      <KeyboardScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: desktop ? u(28) : 22 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* The picture: the droplet with its ripples on the brand gradient,
            and what goes out when a task drops -- one nearby, one remote.
            On desktop the brand panel beside the form carries it instead. */}
        {desktop ? null : (
          <View
            style={{
              height: compactHero ? 150 : liveRoom ? 356 : 290,
              // The drop stays where it was; the strip sits in the 66 px below it.
              paddingBottom: liveRoom ? 66 : 0,
              borderBottomLeftRadius: 36,
              borderBottomRightRadius: 36,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            <HeroBackground radius={0} />
            <Ripples color="rgba(255,255,255,0.75)" size={420} count={4} duration={4000} />
            <View
              style={{
                width: compactHero ? 80 : 108,
                height: compactHero ? 80 : 108,
                borderRadius: 108,
                backgroundColor: '#FFFFFF',
                alignItems: 'center',
                justifyContent: 'center',
                shadowColor: '#000',
                shadowOpacity: 0.2,
                shadowRadius: 22,
                shadowOffset: { width: 0, height: 10 },
                elevation: 8,
              }}
            >
              <Drop size={compactHero ? 40 : 56} fill={t.colors.heroMid} tick="#FFFFFF" />
            </View>
            {compactHero ? null : <FloatCard icon="globe" tone="ai" title="Logo design · Remote" sub="from ₹1,500" style={{ top: 66, right: 16 }} />}
            {compactHero ? null : <FloatCard icon="pin" title="Plumber · 1.2 km" sub="3 offers in 9 min" delay={900} style={{ top: 198, left: 16 }} />}
            <RNText style={tx('800', 22, '#FFFFFF', { letterSpacing: -0.8, position: 'absolute', top: 24, left: 22 })}>
              taskdrop<RNText style={{ color: '#7FE3C4' }}>.</RNText>
            </RNText>
            {compactHero || fromGuest ? null : (
              <Pressable
                onPress={() => void browseAsGuest()}
                accessibilityRole="button"
                accessibilityLabel="Look around first"
                hitSlop={6}
                style={({ pressed }) => ({
                  position: 'absolute',
                  top: 18,
                  right: 16,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 2,
                  paddingVertical: 9,
                  paddingLeft: 15,
                  paddingRight: 11,
                  borderRadius: 999,
                  backgroundColor: onHero.text,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                })}
              >
                <RNText style={tx('700', 14, t.colors.heroMid)}>Look around first</RNText>
                <Icon name="chevronRight" size={16} color={t.colors.heroMid} strokeWidth={2.2} />
              </Pressable>
            )}
            {liveRoom ? <LiveStrip data={live} style={{ position: 'absolute', left: 16, right: 16, bottom: 16 }} /> : null}
          </View>
        )}

        <View
          style={
            desktop
              ? { flex: 1, width: '100%', maxWidth: u(400), alignSelf: 'center', minHeight: u(700) }
              : { flex: 1, paddingHorizontal: 22, paddingTop: 28 }
          }
        >
          <DeskCentered on={desktop} // The footer below is about 73 px tall; the same amount on top keeps the form centred (less on a short window).
          top={u(short ? 8 : 77)} bottom={u(short ? 16 : 0)}>
          {fromGuest ? (
            <Pressable
              onPress={() => {
                declineAccount();
                back();
              }}
              hitSlop={11}
              accessibilityRole="button"
              accessibilityLabel="Not now"
              style={{ alignSelf: 'flex-start', marginBottom: 14 }}
            >
              <HitArea x={8} y={11} />
              <RNText style={tx('700', 14, t.colors.muted)}>Not now</RNText>
            </Pressable>
          ) : null}
          <RNText
            accessibilityRole="header"
            // The desktop frame beside the form already carries the page's one main heading (DesktopAuthFrame).
            {...(desktop ? ({ 'aria-level': 2 } as object) : null)}
            style={
              desktop
                ? tx('800', u(32), t.colors.ink, { letterSpacing: -u(0.7), lineHeight: u(38) })
                : tx('800', 32, t.colors.ink, { letterSpacing: -1.2, lineHeight: 36 })
            }
          >
            {/* Desktop: one line where it fits (the phone breaks the line on purpose); the first page keeps its two lines. */}
            {desktop && stage !== 'number' ? heading.title.replace('\n', ' ') : heading.title}
          </RNText>
          <RNText style={tx('400', desktop ? u(15) : 14, t.colors.muted, { marginTop: desktop ? u(8) : 10, lineHeight: desktop ? u(22) : 21 })}>{heading.sub}</RNText>

          {stage === 'number' ? (
            <>
              {features.signInWhatsApp ? (
                <>
                  <Pressable
                    onPress={() => void startWa()}
                    disabled={waBusy}
                    accessibilityRole="button"
                    accessibilityLabel="Continue with WhatsApp"
                    accessibilityHint="No code to type"
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 10,
                      marginTop: desktop ? u(24) : 26,
                      ...waBtn,
                      backgroundColor: t.colors.waBtn,
                      opacity: waBusy ? 0.7 : 1,
                      transform: [{ scale: pressed ? 0.98 : 1 }],
                    })}
                  >
                    {waBusy ? (
                      <ActivityIndicator color={t.colors.onWaBtn} />
                    ) : (
                      <>
                        <Icon name="chat" size={desktop ? u(19) : 20} color={t.colors.onWaBtn} strokeWidth={2.2} />
                        <RNText style={tx('800', desktop ? u(16) : 16, t.colors.onWaBtn)}>Continue with WhatsApp</RNText>
                      </>
                    )}
                  </Pressable>
                  {/* Desktop keeps the column short (task 1.27): the line is the button's hint there. */}
                  {desktop ? null : <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>No code to type</RNText>}
                  {phoneOn ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: desktop ? u(20) : 18 }}>
                      <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />
                      <RNText style={tx('500', desktop ? u(13) : 12, t.colors.muted)}>or</RNText>
                      <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />
                    </View>
                  ) : null}
                </>
              ) : null}
              {/* Text codes can be switched off (admin, Controls): then no number field and no code button. */}
              {phoneOn ? (
              <>
              {/* The number, big, on a line that fills as it is typed. On a phone the box sits low
                  (under the tall picture), so it scrolls itself above the keyboard when it gets focus. */}
              {desktop ? (
                <>
                  <RNText style={tx('600', u(desktopUi.type.label.fontSize), t.colors.ink, { marginTop: u(20) })}>Mobile number</RNText>
                  <Pressable
                    accessible={false}
                    tabIndex={-1}
                    onPress={() => phoneRef.current?.focus()}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      height: u(desktopUi.field.height),
                      marginTop: u(8),
                      paddingLeft: u(6),
                      paddingRight: u(14),
                      borderRadius: u(desktopUi.field.radius),
                      borderWidth: 1,
                      borderColor: phoneFocused || numberReady ? t.colors.accent : t.colors.line,
                      backgroundColor: t.colors.surface,
                    }}
                  >
                    <View style={{ height: u(36), paddingHorizontal: u(10), borderRadius: u(8), backgroundColor: t.colors.accentSoft, justifyContent: 'center' }}>
                      <RNText style={tx('700', u(14), t.colors.accentDeep)}>+91</RNText>
                    </View>
                    <TextInput
                      ref={phoneRef}
                      value={Platform.OS === 'web' ? spaced(phone) : phone}
                      onChangeText={(v) => setPhone(normalizeMobileInput(v))}
                      onFocus={() => setPhoneFocused(true)}
                      onBlur={() => setPhoneFocused(false)}
                      onSubmitEditing={() => void sendCode()}
                      returnKeyType="send"
                      placeholder="98765 43210"
                      placeholderTextColor={t.colors.muted}
                      keyboardType="number-pad"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      textContentType="telephoneNumber"
                      accessibilityLabel="Mobile number"
                      style={tx('500', u(16), t.colors.ink, { flex: 1, minWidth: 0, padding: 0, marginLeft: u(10), letterSpacing: 0.2 })}
                    />
                    {numberReady ? <Icon name="check" size={u(18)} color={t.colors.accent} strokeWidth={2.6} /> : null}
                  </Pressable>
                </>
              ) : (
              <RevealWhen when={phoneFocused}>
              <Pressable accessible={false} tabIndex={-1} onPress={() => phoneRef.current?.focus()} style={{ marginTop: 28 }}>
                <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.4 })}>YOUR MOBILE NUMBER</RNText>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
                  <View
                    style={{
                      backgroundColor: t.colors.accentSoft,
                      borderRadius: 999,
                      paddingHorizontal: 11,
                      paddingVertical: 6,
                    }}
                  >
                    <RNText style={tx('700', 15, t.colors.accentDeep)}>+91</RNText>
                  </View>
                  <TextInput
                    ref={phoneRef}
                    // Phones get the plain digits: re-writing the box's text with a space in it while keys
                    // arrive quickly made Android drop or reorder digits (P1-2). The web box can take the space.
                    value={Platform.OS === 'web' ? spaced(phone) : phone}
                    onChangeText={(v) => setPhone(normalizeMobileInput(v))}
                    onFocus={() => setPhoneFocused(true)}
                    onBlur={() => setPhoneFocused(false)}
                    onSubmitEditing={() => void sendCode()}
                    returnKeyType="send"
                    placeholder="98765 43210"
                    placeholderTextColor={t.colors.muted}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    textContentType="telephoneNumber"
                    accessibilityLabel="Mobile number"
                    style={tx('700', 28, t.colors.ink, { flex: 1, minWidth: 0, padding: 0, letterSpacing: 1.2 })}
                  />
                  {numberReady ? <Icon name="check" size={20} color={t.colors.accent} strokeWidth={2.6} /> : null}
                </View>
                <View style={{ height: 3, borderRadius: 3, backgroundColor: t.colors.line, marginTop: 12, overflow: 'hidden' }}>
                  <Animated.View
                    style={{
                      height: 3,
                      backgroundColor: phoneFocused || numberReady ? t.colors.accent : t.colors.muted,
                      width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                    }}
                  />
                </View>
              </Pressable>
              </RevealWhen>
              )}

              <PrimaryButton
                label={busy ? 'Sending…' : 'Text me a code'}
                // Desktop: the button always looks ready (deep jade); with an incomplete number a press only focuses the box.
                onPress={() => {
                  if (desktop && !numberReady) {
                    phoneRef.current?.focus();
                    flash('Enter a 10-digit mobile number');
                    return;
                  }
                  void sendCode();
                }}
                busy={busy}
                disabled={desktop ? false : !numberReady}
                style={desktop ? { ...mainBtn, marginTop: u(12) } : { marginTop: 26, borderRadius: 999 }}
              />
              </>
              ) : null}
              {/* Phone: one quiet line under the code button (review A5). */}
              {fromGuest || desktop ? null : (
                <RNText style={tx('500', 13, t.colors.muted, { textAlign: 'center', marginTop: 14, lineHeight: 19 })}>
                  Not ready?{' '}
                  <RNText onPress={() => void browseAsGuest()} accessibilityRole="link" style={tx('700', 13, t.colors.accentDeep)}>
                    Browse tasks without an account
                  </RNText>
                </RNText>
              )}
              {desktop ? null : consent}

              {/* The other two ways in, side by side and quieter. Desktop: straight under the code button, no divider. */}
              {!desktop && (features.signInGoogle || features.signInPassword || (features.signInApple && Platform.OS === 'ios')) ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: desktop ? u(24) : 26 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />
                <RNText style={tx('500', desktop ? u(13) : 12, t.colors.muted)}>or use</RNText>
                <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />
              </View>
              ) : null}
              {features.signInApple && Platform.OS === 'ios' ? (
                <View style={{ marginTop: 14 }}>
                  <AppleSignInButton onPress={() => void appleSignIn()} busy={appleBusy} />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', gap: desktop ? u(12) : 10, marginTop: desktop ? u(12) : 14 }}>
                {features.signInGoogle ? (
                <Pressable
                  onPress={() => void googleSignIn()}
                  disabled={googleBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Continue with Google"
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    ...outlined,
                    backgroundColor: t.colors.surface,
                    borderWidth: 1,
                    borderColor: t.colors.line,
                    opacity: googleBusy ? 0.6 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  })}
                >
                  {googleBusy ? (
                    <ActivityIndicator color={t.colors.ink} />
                  ) : (
                    <>
                      <RNText aria-hidden style={tx('800', desktop ? u(16) : 16, '#4285F4')}>G</RNText>
                      <RNText style={tx('700', desktop ? u(15) : 14, t.colors.ink)}>Google</RNText>
                    </>
                  )}
                </Pressable>
                ) : null}
                {features.signInPassword ? (
                <Pressable
                  onPress={() => setPwOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Sign in with username and password"
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    ...outlined,
                    backgroundColor: t.colors.surface,
                    borderWidth: 1,
                    borderColor: t.colors.line,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  })}
                >
                  <RNText style={tx('800', desktop ? u(16) : 16, t.colors.accentDeep)}>@</RNText>
                  <RNText style={tx('700', desktop ? u(15) : 14, t.colors.ink)}>Username</RNText>
                </Pressable>
                ) : null}
              </View>

              {/* Desktop: look around first, as a clear text button under the other ways in (review A5; the phone has
                  the pill and the link instead). The account is made at the last step (design D15). */}
              {fromGuest || !desktop ? null : (
                <Pressable
                  onPress={() => void browseAsGuest()}
                  accessibilityRole="button"
                  accessibilityLabel="Continue as guest"
                  accessibilityHint="Look around first. Make your account when you post, offer or pay."
                  style={({ pressed }) => ({ height: u(44), marginTop: u(8), alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
                >
                  <RNText style={tx('700', u(15), t.colors.ink, { textDecorationLine: 'underline' })}>Look around first, as a guest</RNText>
                </Pressable>
              )}
              {desktop ? consent : null}

            </>
          ) : stage === 'birth' ? (
            <>
              {/* W3-9: a new account is about to be made for this number, so it is named big and clear,
                  with a way back to fix it if it is not the number they meant. */}
              <View style={{ marginTop: 22 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ backgroundColor: t.colors.goldSoft, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 }}>
                    <RNText style={tx('700', 12, t.colors.goldInk)}>New account</RNText>
                  </View>
                  <Pressable onPress={editNumber} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change the number">
                    <RNText style={tx('700', 13, t.colors.accentDeep)}>Wrong number? Change</RNText>
                  </Pressable>
                </View>
                <RNText
                  testID="new-account-number"
                  accessibilityLabel={waBirth ? `New account for number ending ${waLast4 ?? ""}` : `New account for number plus 91 ${phone.split("").join(" ")}`}
                  style={tx('800', 28, t.colors.ink, { marginTop: 12, letterSpacing: 1.2 })}
                >
                  {waBirth ? maskedMobile(waLast4) : `+91 ${spaced(phone)}`}
                </RNText>
                <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 19 })}>
                  No account uses this number yet, so we will make one for it.
                </RNText>
              </View>
              <View style={{ marginTop: 26 }}>
                <BirthDateField value={dob} onChange={setDob} onSubmit={() => void confirmBirth()} autoFocus />
              </View>
              <PrimaryButton
                label={busy ? waBirth ? 'Please wait…' : 'Sending…' : waBirth ? 'Continue' : 'Text me a code'}
                onPress={() => void confirmBirth()}
                busy={busy}
                disabled={!parseBirthDate(dob.day, dob.month, dob.year)}
                style={desktop ? { ...mainBtn, marginTop: 26 } : { marginTop: 26, borderRadius: 999 }}
              />
              {consent}
            </>
          ) : stage === 'whatsapp' ? (
            <>
              <View style={{ marginTop: 22, backgroundColor: t.colors.surface, borderRadius: 14, borderWidth: 1, borderColor: t.colors.line, paddingVertical: 14, paddingHorizontal: 16 }}>
                <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.4 })}>YOUR MESSAGE</RNText>
                <RNText testID="wa-text" selectable style={tx('700', 16, t.colors.ink, { marginTop: 6, lineHeight: 22 })}>
                  {waInfo?.text ?? ''}
                </RNText>
              </View>
              <Pressable
                onPress={openWa}
                accessibilityRole="button"
                accessibilityLabel="Open WhatsApp again"
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  marginTop: 22,
                  ...waBtn,
                  backgroundColor: t.colors.waBtn,
                  transform: [{ scale: pressed ? 0.98 : 1 }],
                })}
              >
                <Icon name="chat" size={desktop ? u(19) : 20} color={t.colors.onWaBtn} strokeWidth={2.2} />
                <RNText style={tx('800', desktop ? u(16) : 16, t.colors.onWaBtn)}>Open WhatsApp again</RNText>
              </Pressable>
              <Pressable
                onPress={cancelWa}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                style={({ pressed }) => ({
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginTop: desktop ? u(12) : 12,
                  ...outlined,
                  backgroundColor: t.colors.surface,
                  borderWidth: 1,
                  borderColor: t.colors.line,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                })}
              >
                <RNText style={tx('700', 14, t.colors.ink)}>Cancel</RNText>
              </Pressable>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 22 }}>
                <ActivityIndicator color={t.colors.accent} />
                <RNText style={tx('600', 13, t.colors.muted)}>Waiting for your message…</RNText>
              </View>
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 22 }}>
                <View
                  style={{
                    backgroundColor: door === 'signin' ? t.colors.accentSoft : t.colors.goldSoft,
                    borderRadius: 999,
                    paddingHorizontal: 11,
                    paddingVertical: 5,
                  }}
                >
                  <RNText style={tx('700', 12, door === 'signin' ? t.colors.accentDeep : t.colors.goldInk)}>
                    {door === 'signin' ? 'Returning member' : 'New account'}
                  </RNText>
                </View>
                <RNText style={tx('700', 16, t.colors.ink, { flex: 1 })} numberOfLines={1}>
                  +91 {spaced(phone)}
                </RNText>
                <Pressable onPress={editNumber} hitSlop={8} accessibilityRole="button">
                  <RNText style={tx('700', 13, t.colors.accentDeep)}>Change</RNText>
                </Pressable>
              </View>

              {/* Six beads on a string. Each fills as its digit arrives. The beads and the test code
                  scroll up clear of the keyboard while the code box is in use. */}
              <RevealWhen when={codeFocused} again={devCode}>
              <Pressable accessible={false} tabIndex={-1} onPress={() => codeRef.current?.focus()} style={{ marginTop: 26 }}>
                <View style={{ justifyContent: 'center' }}>
                  <View
                    style={{ position: 'absolute', left: 22, right: 22, height: 2, backgroundColor: t.colors.line }}
                  />
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    {[0, 1, 2, 3, 4, 5].map((i) => {
                      const v = otp[i] ?? '';
                      const next = codeFocused && i === Math.min(otp.length, 5) && !v;
                      return (
                        <View
                          key={i}
                          style={{
                            width: 46,
                            height: 46,
                            borderRadius: 46,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: v ? t.colors.btn : t.colors.bg,
                            borderWidth: 2,
                            borderColor: v ? t.colors.btn : next ? t.colors.accent : t.colors.line,
                            ...(next && Platform.OS === 'web' ? ({ boxShadow: `0 0 0 4px ${t.colors.accentSoft}` } as object) : null),
                          }}
                        >
                          <RNText style={tx('800', 19, v ? t.colors.onBtn : t.colors.muted)}>{v || '·'}</RNText>
                        </View>
                      );
                    })}
                  </View>
                </View>
                {/* The real field. Invisible, but it is what receives the code. */}
                <TextInput
                  ref={codeRef}
                  value={otp}
                  onFocus={() => setCodeFocused(true)}
                  onBlur={() => setCodeFocused(false)}
                  onChangeText={(v) => setOtp(v.replace(/[^0-9]/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={6}
                  // Browsers only know "one-time-code"; react-native-web passes "sms-otp" through untouched, which
                  // they ignore, so phones never offered the code from the SMS on the website (one-tap plan 1.1).
                  autoComplete={Platform.OS === 'web' ? 'one-time-code' : 'sms-otp'}
                  textContentType="oneTimeCode"
                  accessibilityLabel="Six-digit code"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 46, opacity: 0 }}
                />
              </Pressable>

              {devCode ? (
                <View
                  style={{
                    marginTop: 18,
                    backgroundColor: t.colors.goldSoft,
                    borderRadius: 14,
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                    alignItems: 'center',
                  }}
                >
                  <RNText style={tx('600', 12, t.colors.goldInk)}>Test mode: no SMS is sent. Type this code.</RNText>
                  <RNText
                    testID="dev-code"
                    accessibilityLabel="Test code"
                    selectable
                    style={tx('800', 24, t.colors.goldInk, { letterSpacing: 6, marginTop: 4 })}
                  >
                    {devCode}
                  </RNText>
                </View>
              ) : null}
              </RevealWhen>

              <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: 22 }}>
                {busy ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ActivityIndicator color={t.colors.accent} />
                    <RNText style={tx('600', 13, t.colors.muted)}>{complete ? 'Checking…' : 'Sending…'}</RNText>
                  </View>
                ) : (
                  <ResendLink at={resendAt} onPress={() => void sendCode()} />
                )}
              </View>

              <PrimaryButton
                label="Verify and continue"
                onPress={() => void verify()}
                busy={busy && complete}
                disabled={!complete}
                style={desktop ? { ...mainBtn, marginTop: 22 } : { marginTop: 22, borderRadius: 999 }}
              />
            </>
          )}

          </DeskCentered>
          {desktop ? null : <View style={{ flex: 1 }} />}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: desktop ? 'auto' : 28, paddingTop: desktop ? 28 : 0 }}>
            <Icon name="shield" size={desktop ? u(14) : 13} color={t.colors.muted} />
            <RNText style={tx('400', desktop ? u(12.5) : 12, t.colors.muted)}>One account for hiring and earning.</RNText>
          </View>
          {/* The public pages: a full page load, so they open before any sign-in. The website only. */}
          {Platform.OS === 'web' ? (
            <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: desktop ? u(15) : 14, marginTop: 10 }}>
              {FRONT_DOOR_LINKS.map(([path, label]) => (
                <Pressable key={path} {...linkTo(path, () => goTo(path))} hitSlop={{ top: 13, bottom: 13, left: 6, right: 6 }} accessibilityRole="link">
                  <HitArea x={6} y={13} />
                  <RNText style={tx('600', 12, t.colors.text, { textDecorationLine: 'underline' })}>{label}</RNText>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: desktop ? u(15) : 14, marginTop: 10 }}>
            {(
              [
                ['terms', 'Terms'],
                ['privacy', 'Privacy'],
                ['refunds', 'Refunds'],
                ['shipping', 'Shipping'],
                ['contact-us', 'Contact'],
                ['copyright', 'Copyright'],
                ['support', 'Support'],
              ] as const
            ).map(([page, label]) => (
              <Pressable key={page} {...linkTo(`/${page}`, () => go(page))} hitSlop={{ top: 13, bottom: 13, left: 6, right: 6 }} accessibilityRole="link">
                {/* B172: 15 px links, 40 px to tap; the 14 px gaps between them are shared. */}
                <HitArea x={6} y={13} />
                <RNText style={tx('500', 12, t.colors.muted, { textDecorationLine: 'underline' })}>{label}</RNText>
              </Pressable>
            ))}
          </View>
        </View>
      </KeyboardScrollView>

      {/* Desktop: a quiet link at the top right of the panel, to what "How TaskDrop works" opens everywhere else. */}
      {desktop ? (
        <Pressable
          onPress={() => go('intro', { replay: true, from: 'signin' })}
          accessibilityRole="link"
          accessibilityLabel="How TaskDrop works"
          hitSlop={8}
          style={{ position: 'absolute', top: u(28), right: u(40), zIndex: 2 }}
        >
          <RNText style={tx('500', u(14), t.colors.muted)}>How TaskDrop works</RNText>
        </Pressable>
      ) : null}

      <BottomSheet
        visible={pwOpen}
        onClose={() => setPwOpen(false)}
        title="Sign in with a username"
        subtitle="For accounts that have set a password in Settings → Security."
        footer={<PrimaryButton label="Sign in" onPress={() => void passwordSignIn()} busy={pwBusy} />}
      >
        <Field
          label="Username"
          value={username}
          onChangeText={(v) => {
            setUsername(v.replace(/[^a-zA-Z0-9_@]/g, '').toLowerCase());
            setPwMissing(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="yourname"
          left={<RNText style={tx('600', 15, t.colors.muted)}>@</RNText>}
        />
        <Field
          label="Password"
          value={password}
          onChangeText={(v) => {
            setPasswordText(v);
            setPwMissing(null);
          }}
          secureTextEntry
          autoCapitalize="none"
          style={{ marginTop: 14 }}
          returnKeyType="go"
          onSubmitEditing={() => void passwordSignIn()}
        />
        {pwMissing ? (
          // B179: said under the boxes too, not only in a toast that is gone in 2 seconds.
          <RNText accessibilityRole="alert" style={tx('600', 13, t.colors.signalDeep, { marginTop: 10 })}>
            {pwMissing}
          </RNText>
        ) : null}
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 12, lineHeight: 18 })}>
          Forgot it? Use your mobile number instead, then set a new password in Settings → Security within 15 minutes.
        </RNText>
      </BottomSheet>
      <ConfirmDialog
        visible={askAdult}
        title={`Are you ${MIN_SIGNUP_AGE} or older?`}
        message={`You need to be ${MIN_SIGNUP_AGE} or older to use TaskDrop.`}
        confirmLabel={`I am ${MIN_SIGNUP_AGE} or older`}
        onConfirm={() => {
          setAskAdult(false);
          void guestAdult.confirm();
          enterAsGuest();
        }}
        onCancel={() => setAskAdult(false)}
      />
    </Screen>
  );
}
