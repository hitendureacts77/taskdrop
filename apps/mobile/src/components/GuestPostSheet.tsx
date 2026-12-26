import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text as RNText,
  TextInput,
  View,
} from 'react-native';
import { parseBirthDate } from '@taskdrop/rules';
import { PrimaryButton } from './kit';
import { HitArea, tx } from './primitives';
import { Icon } from './Icon';
import { BirthDateField, EMPTY_BIRTH_DATE } from './BirthDateField';
import { AgeLocked, TurnedAway } from './AgeGate';
import { ResendLink } from './ResendLink';
import { holdUsernameGate, markUsernameSet } from './UsernameGate';
import { useAppConfig } from './AppGate';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { useLayout } from '../lib/layout';
import { useReducedMotion } from '../lib/motion';
import { normalizeMobileInput, spacedMobile } from '../lib/phone';
import { maskedMobile } from '../lib/whatsappSignIn';
import { useSignInFlow } from '../lib/useSignInFlow';
import { forgotPassword } from '../lib/forgotPassword';
import { phoneCodeOffered } from '../lib/phoneCodeDoor';
import { ACCOUNT_COPY, clearGuestHandoff, markGuestHandoff } from '../lib/guest';
import { autoUsername } from '../lib/autoUsername';
import { isPlaceholderName, neighbourName } from '../lib/placeholderName';
import { ApiError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { getProfile, updateProfile } from '../data/api';
import { updateProfileExtras, usernameAvailable } from '../data/extras';
import { ageStatus } from '../data/age';

/**
 * A guest's "Post my task" (review A2, 3 Dec 2026): a sheet over the Review step, so the task stays in view, instead
 * of a pop-up and then a full sign-in page. The same steps as the sign-in page (lib/useSignInFlow): the number, a
 * code, and the birth date for a new account (the server checks 18+ again and decides); WhatsApp and Google beside
 * them. A new account gets a username picked for it (lib/autoUsername), changeable later in Account, so there is no
 * extra screen. Once the account is ready, `onReady` posts the task. Rises in 220 ms; with reduced motion it is
 * simply there.
 */
export function GuestPostSheet({
  visible,
  onClose,
  onReady,
  reason = 'post',
}: {
  visible: boolean;
  onClose: () => void;
  onReady: () => void;
  /** Posting the task, or signing in for "Enhance my post with AI" (owner, 5 Dec 2026). */
  reason?: 'post' | 'enhance';
}) {
  const forAi = reason === 'enhance';
  const t = useTheme();
  const { desktop, tablet, nativeWide } = useLayout();
  const wide = desktop || tablet || nativeWide;
  const reduced = useReducedMotion();
  const { go, reset } = useNav();
  const { flash } = useActions();
  const { signInWithGoogle, signOut } = useAuth();
  const { features } = useAppConfig();

  // While the sheet shows, a sign-in is the guest's own: their half-made post and drafts move into the account
  // (lib/guestHandoff.ts), and the username gate waits for the sheet to pick one.
  useEffect(() => {
    if (!visible) return;
    markGuestHandoff();
    holdUsernameGate(true);
    return () => {
      clearGuestHandoff();
      holdUsernameGate(false);
    };
  }, [visible]);

  // ------------------------------------------------ once signed in ---
  const [finishing, setFinishing] = useState<'no' | 'wait' | 'retry'>('no');
  const finishInFlight = useRef(false);
  const finish = async () => {
    if (finishInFlight.current) return;
    finishInFlight.current = true;
    setFinishing('wait');
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('Please sign in again');
      // An older account that never gave its birth date answers the age check first (components/AgeGate, once the
      // sheet closes); the task waits on Review for their tap. The server keeps its own 18+ rules (migration 082).
      if ((await ageStatus(user.id).catch(() => 'ok' as const)) === 'needed') {
        setFinishing('no');
        onClose();
        return;
      }
      const p = await getProfile(user.id, { fresh: true });
      const handle = p?.username || (await pickUsername(user.id, p?.display_name));
      // A made-up name (it can hold the phone's digits) becomes a neighbourly one, as the old quick finish did.
      if (isPlaceholderName(p?.display_name)) {
        await updateProfile(user.id, { displayName: handle.startsWith('neighbour_') ? 'Neighbour' : neighbourName(handle) });
      }
      markUsernameSet(user.id);
      setFinishing('no');
      onReady();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not finish setup');
      setFinishing('retry');
    } finally {
      finishInFlight.current = false;
    }
  };

  const flow = useSignInFlow({ onSignedIn: () => finish() });
  const {
    stage, setStage, phone, setPhone, otp, setOtp, devCode, dob, setDob, turnedAway, setTurnedAway, ageLocked, refusedSignedIn,
    door, busy, resendAt, phoneRef, codeRef, waInfo, waBusy, waBirth, waLast4, numberReady, complete,
    sendCode, confirmBirth, supportFixed, verify, startWa, cancelWa, openWa, editNumber,
  } = flow;
  const [codeFocused, setCodeFocused] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // On the web the page goes to Google and back; the kept post then waits on Review for one more tap.
  const googleSignIn = async () => {
    forgotPassword.clear();
    setGoogleBusy(true);
    try {
      await signInWithGoogle('signin');
      await finish();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not sign in with Google';
      if (msg !== 'Sign-in was cancelled') flash(msg);
    } finally {
      setGoogleBusy(false);
    }
  };

  // ------------------------------------------------------- the rise ---
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      rise.setValue(0);
      return;
    }
    if (reduced) {
      rise.setValue(1);
      return;
    }
    const anim = Animated.timing(rise, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web' });
    anim.start();
    return () => anim.stop();
  }, [visible, reduced, rise]);

  const notNow = () => {
    if (busy || finishing === 'wait') return;
    if (stage === 'whatsapp') cancelWa();
    onClose();
  };

  if (!visible) return null;

  // Under 18: the same refusal the sign-in page shows, over everything.
  if (turnedAway || (stage === 'birth' && ageLocked)) {
    // A refused account stays signed in nowhere.
    const signOutRefused = () => signOut({ everywhere: true }).catch(() => {});
    const closeRefusal = () => {
      setDob(EMPTY_BIRTH_DATE);
      setTurnedAway(false);
      if (waBirth) cancelWa();
      else setStage('number');
    };
    return (
      <Modal visible transparent={false} animationType="none" onRequestClose={closeRefusal}>
        {turnedAway ? (
          <TurnedAway
            onDone={async () => {
              if (refusedSignedIn.current) await signOutRefused();
              closeRefusal();
              setPhone('');
              onClose();
            }}
            onSupport={async () => {
              closeRefusal();
              onClose();
              if (!refusedSignedIn.current) return go('support');
              reset('support');
              await signOutRefused();
            }}
          />
        ) : (
          <AgeLocked actionLabel="Back" onAction={closeRefusal} onSupport={() => { closeRefusal(); onClose(); go('support'); }} onFixed={supportFixed} />
        )}
      </Modal>
    );
  }

  const copy = forAi ? { title: 'Sign in to enhance your post.' } : ACCOUNT_COPY.post;
  const doneLabel = forAi ? 'Sign in' : 'Post my task';
  // No texted codes for people (owner, 5 Dec 2026): WhatsApp and Google only; the number box is for test browsers.
  const phoneOn = phoneCodeOffered(features.signInPhone);
  const cap = (label: string, top: number) => (
    <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: top })}>{label}</RNText>
  );
  const box = { borderWidth: 1.5, borderColor: t.colors.line, borderRadius: 14, backgroundColor: t.colors.surface } as const;

  const numberBlock = stage === 'number' ? (
    <View style={{ ...box, flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, paddingHorizontal: 10, height: 52, borderColor: numberReady ? t.colors.accent : t.colors.line }}>
      <View style={{ backgroundColor: t.colors.accentSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
        <RNText style={tx('700', 14, t.colors.accentDeep)}>+91</RNText>
      </View>
      <TextInput
        ref={phoneRef}
        value={Platform.OS === 'web' ? spacedMobile(phone) : phone}
        onChangeText={(v) => setPhone(normalizeMobileInput(v))}
        onSubmitEditing={() => void sendCode()}
        returnKeyType="send"
        placeholder="98765 43210"
        placeholderTextColor={t.colors.muted}
        keyboardType="number-pad"
        inputMode="numeric"
        autoComplete="tel-national"
        textContentType="telephoneNumber"
        accessibilityLabel="Mobile number"
        style={tx('700', 17, t.colors.ink, { flex: 1, minWidth: 0, padding: 0, letterSpacing: 0.6 })}
      />
      {numberReady ? <Icon name="check" size={18} color={t.colors.accent} strokeWidth={2.6} /> : null}
    </View>
  ) : (
    <View style={{ ...box, flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, paddingHorizontal: 10, height: 52, borderColor: t.colors.accent }}>
      <View style={{ backgroundColor: t.colors.accentSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
        <RNText style={tx('700', 14, t.colors.accentDeep)}>+91</RNText>
      </View>
      <RNText testID="new-account-number" style={tx('700', 16, t.colors.ink, { flex: 1 })} numberOfLines={1}>
        {waBirth ? maskedMobile(waLast4).replace(/^\+91\s*/, '') : spacedMobile(phone)}
      </RNText>
      <Pressable onPress={editNumber} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change the number">
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Change</RNText>
      </Pressable>
    </View>
  );

  const codeBlock = (
    <>
      {cap('CODE WE SENT', 14)}
      <Pressable accessible={false} tabIndex={-1} onPress={() => codeRef.current?.focus()} style={{ marginTop: 8 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const v = otp[i] ?? '';
            const next = codeFocused && i === Math.min(otp.length, 5) && !v;
            return (
              <View key={i} style={{ ...box, flex: 1, height: 52, alignItems: 'center', justifyContent: 'center', borderColor: next || v ? t.colors.accent : t.colors.line }}>
                <RNText style={tx('800', 20, t.colors.ink)}>{v}</RNText>
              </View>
            );
          })}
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
          autoComplete={Platform.OS === 'web' ? 'one-time-code' : 'sms-otp'}
          textContentType="oneTimeCode"
          accessibilityLabel="Six-digit code"
          style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 52, opacity: 0 }}
        />
      </Pressable>
      {devCode ? (
        <View style={{ marginTop: 10, backgroundColor: t.colors.goldSoft, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, alignItems: 'center' }}>
          <RNText style={tx('600', 12, t.colors.goldInk)}>Test mode: no SMS is sent. Type this code.</RNText>
          <RNText testID="dev-code" accessibilityLabel="Test code" selectable style={tx('800', 22, t.colors.goldInk, { letterSpacing: 6, marginTop: 2 })}>
            {devCode}
          </RNText>
        </View>
      ) : null}
      <View style={{ alignItems: 'center', marginTop: 10 }}>
        {busy && !complete ? <ActivityIndicator color={t.colors.accent} /> : <ResendLink at={resendAt} onPress={() => void sendCode()} />}
      </View>
    </>
  );

  const birthBlock = (
    <>
      {cap('DATE OF BIRTH', 14)}
      {waBirth ? null : (
        <RNText style={tx('500', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>No account uses this number yet, so we will make one for it.</RNText>
      )}
      <View style={{ marginTop: 8 }}>
        <BirthDateField value={dob} onChange={setDob} onSubmit={() => void confirmBirth()} />
      </View>
    </>
  );

  const waitingWa = (
    <>
      <View style={{ ...box, marginTop: 14, paddingVertical: 12, paddingHorizontal: 14 }}>
        <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>YOUR MESSAGE</RNText>
        <RNText testID="wa-text" selectable style={tx('700', 15, t.colors.ink, { marginTop: 6, lineHeight: 21 })}>
          {waInfo?.text ?? ''}
        </RNText>
      </View>
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 10, lineHeight: 19 })}>
        Tap send in WhatsApp, then tap &quot;Yes, it&apos;s me&quot; in TaskDrop&apos;s reply and come back here.
      </RNText>
      <Pressable
        onPress={openWa}
        accessibilityRole="button"
        accessibilityLabel="Open WhatsApp again"
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 14, paddingVertical: 15, borderRadius: 999, backgroundColor: t.colors.waBtn, transform: [{ scale: pressed ? 0.98 : 1 }] })}
      >
        <Icon name="chat" size={20} color={t.colors.onWaBtn} strokeWidth={2.2} />
        <RNText style={tx('800', 16, t.colors.onWaBtn)}>Open WhatsApp again</RNText>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14 }}>
        <ActivityIndicator color={t.colors.accent} />
        <RNText style={tx('600', 13, t.colors.muted)}>Waiting for your message…</RNText>
      </View>
      <Pressable onPress={cancelWa} accessibilityRole="button" style={{ alignItems: 'center', paddingVertical: 10, marginTop: 4 }}>
        <RNText style={tx('700', 14, t.colors.accentDeep)}>Use my number instead</RNText>
      </Pressable>
    </>
  );

  // The main button follows the step: a code first, then the post itself.
  const main =
    stage === 'code'
      ? { label: doneLabel, onPress: () => void verify(), disabled: !complete, busy: busy && complete }
      : stage === 'birth'
        ? { label: waBirth ? doneLabel : 'Text me a code', onPress: () => void confirmBirth(), disabled: !parseBirthDate(dob.day, dob.month, dob.year), busy }
        : { label: busy ? 'Sending…' : 'Text me a code', onPress: () => void sendCode(), disabled: !numberReady, busy };

  const others = stage === 'number' && (features.signInWhatsApp || features.signInGoogle) && phoneOn;

  const body =
    finishing !== 'no' ? (
      <View style={{ alignItems: 'center', paddingVertical: 28 }}>
        {finishing === 'wait' ? (
          <>
            <ActivityIndicator color={t.colors.accent} />
            <RNText style={tx('600', 14, t.colors.muted, { marginTop: 10 })}>{forAi ? 'Signing you in…' : 'Posting your task…'}</RNText>
          </>
        ) : (
          <>
            <RNText accessibilityRole="alert" style={tx('700', 15, t.colors.ink, { textAlign: 'center' })}>Could not finish setup</RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, textAlign: 'center', lineHeight: 19 })}>
              {forAi ? 'You are signed in and your task is still here. Try again.' : 'You are signed in and your task is still here. Try again to post it.'}
            </RNText>
            <PrimaryButton label="Try again" onPress={() => void finish()} style={{ marginTop: 16, alignSelf: 'stretch' }} />
          </>
        )}
      </View>
    ) : stage === 'whatsapp' ? (
      waitingWa
    ) : !phoneOn && stage === 'number' ? (
      // Text codes switched off (admin, Controls): WhatsApp is the way in.
      <>
        {features.signInWhatsApp ? (
          <Pressable
            onPress={() => void startWa()}
            disabled={waBusy}
            accessibilityRole="button"
            accessibilityLabel="Continue with WhatsApp"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18, paddingVertical: 15, borderRadius: 999, backgroundColor: t.colors.waBtn, opacity: waBusy ? 0.7 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] })}
          >
            {waBusy ? <ActivityIndicator color={t.colors.onWaBtn} /> : (
              <>
                <Icon name="chat" size={20} color={t.colors.onWaBtn} strokeWidth={2.2} />
                <RNText style={tx('800', 16, t.colors.onWaBtn)}>Continue with WhatsApp</RNText>
              </>
            )}
          </Pressable>
        ) : null}
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10, lineHeight: 18 })}>
          You must be 18 or older. We pick a username for you; change it any time in Account.
        </RNText>
        {features.signInGoogle ? (
          <Pressable onPress={() => void googleSignIn()} disabled={googleBusy} accessibilityRole="button" accessibilityLabel="Continue with Google" style={{ alignItems: 'center', paddingVertical: 12, marginTop: 6 }}>
            {googleBusy ? <ActivityIndicator color={t.colors.ink} /> : <RNText style={tx('700', 14, t.colors.accentDeep)}>Or continue with Google</RNText>}
          </Pressable>
        ) : null}
      </>
    ) : (
      <>
        {waBirth ? null : (
          <>
            {cap('YOUR MOBILE NUMBER', 16)}
            {numberBlock}
          </>
        )}
        {stage === 'code' ? codeBlock : null}
        {stage === 'birth' ? birthBlock : null}
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10, lineHeight: 18 })}>
          You must be 18 or older. We pick a username for you; change it any time in Account.
        </RNText>
        <PrimaryButton label={main.label} onPress={main.onPress} busy={main.busy} disabled={main.disabled} style={{ marginTop: 14, borderRadius: 999 }} />
        {stage === 'code' && door === 'signin' && !forAi ? (
          <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>Welcome back: your task posts once the code matches.</RNText>
        ) : null}
        {others ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <RNText style={tx('500', 13, t.colors.muted)}>Or continue with</RNText>
            {features.signInWhatsApp ? (
              <Pressable onPress={() => void startWa()} disabled={waBusy} accessibilityRole="button" accessibilityLabel="Continue with WhatsApp" style={chip(t)}>
                {waBusy ? <ActivityIndicator size="small" color={t.colors.ink} /> : <RNText style={tx('700', 13, t.colors.ink)}>WhatsApp</RNText>}
              </Pressable>
            ) : null}
            {features.signInGoogle ? (
              <Pressable onPress={() => void googleSignIn()} disabled={googleBusy} accessibilityRole="button" accessibilityLabel="Continue with Google" style={chip(t)}>
                {googleBusy ? <ActivityIndicator size="small" color={t.colors.ink} /> : <RNText style={tx('700', 13, t.colors.ink)}>Google</RNText>}
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </>
    );

  return (
    <Modal visible transparent animationType="none" onRequestClose={notNow} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Animated.View style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', alignItems: wide ? 'center' : 'stretch', backgroundColor: 'rgba(8,10,12,0.42)', opacity: rise }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Not now" onPress={notNow} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
          <Animated.View
            accessibilityViewIsModal
            style={{
              width: wide ? 440 : undefined,
              maxWidth: '100%',
              maxHeight: '92%',
              backgroundColor: t.colors.surface,
              borderTopLeftRadius: 30,
              borderTopRightRadius: 30,
              borderBottomLeftRadius: wide ? 30 : 0,
              borderBottomRightRadius: wide ? 30 : 0,
              shadowColor: '#000',
              shadowOpacity: 0.22,
              shadowRadius: 30,
              shadowOffset: { width: 0, height: -6 },
              elevation: 16,
              transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [wide ? 16 : 480, 0] }) }],
            }}
          >
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 10, paddingBottom: 22 }} showsVerticalScrollIndicator={false}>
              {wide ? null : <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: t.colors.line, marginBottom: 12 }} />}
              <RNText accessibilityRole="header" style={tx('800', 24, t.colors.ink, { letterSpacing: -0.6, lineHeight: 30, marginTop: wide ? 12 : 0 })}>
                {copy.title}
              </RNText>
              <RNText style={tx('400', 14, t.colors.muted, { marginTop: 6, lineHeight: 21 })}>
                {forAi
                  ? 'AI help needs an account. Sign in with WhatsApp or Google; your task stays saved and the AI rewrites it right after.'
                  : phoneOn
                    ? 'Post it with your number. Your task stays saved while you do.'
                    : 'Sign in with WhatsApp or Google to post it. Your task stays saved while you do.'}
              </RNText>
              {body}
              {finishing === 'wait' ? null : (
                <Pressable onPress={notNow} accessibilityRole="button" accessibilityLabel="Not now" hitSlop={6} style={{ alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 16, marginTop: 4 }}>
                  <HitArea x={8} y={6} />
                  <RNText style={tx('700', 14, t.colors.muted)}>Not now</RNText>
                </Pressable>
              )}
            </ScrollView>
          </Animated.View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const chip = (t: ReturnType<typeof useTheme>) => ({
  height: 32,
  paddingHorizontal: 12,
  borderRadius: 999,
  borderWidth: 1,
  borderColor: t.colors.line,
  backgroundColor: t.colors.surface,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
});

/** A username for a new account (review A2): free, saved, and returned. A clash just tries another. */
async function pickUsername(userId: string, realName: string | null | undefined): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const candidate = autoUsername(isPlaceholderName(realName) ? null : realName);
    if ((await usernameAvailable(candidate)) === false) continue;
    try {
      await updateProfileExtras(userId, { username: candidate });
      return candidate;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE') continue;
      throw e;
    }
  }
  throw new Error('Could not pick a username. Try again.');
}
