import { useEffect, useRef, useState } from 'react';
import { Linking, type TextInputInstance } from 'react-native';
import { MIN_SIGNUP_AGE, ageOn, parseBirthDate } from '@taskdrop/rules';
import { useActions } from '../providers/AppStateProvider';
import { AuthError, useAuth, type WhatsAppStart } from '../providers/AuthProvider';
import { EMPTY_BIRTH_DATE, type BirthDateParts } from '../components/BirthDateField';
import { ageLock, claimSupportFix, recordBirthDate } from '../data/age';
import { birthStep } from './ageLock';
import { forgotPassword } from './forgotPassword';
import { isReadyMobile, spacedMobile } from './phone';
import { listenForSmsCode } from './webOtp';
import { onBackInFront } from './inFront';
import { WA_POLL_MS, nextWaStep, shouldPoll } from './whatsappSignIn';

/**
 * The number, code, birth-date and WhatsApp steps of signing in, shared by the sign-in page (screens/AccessScreen)
 * and the guest's "Post my task" sheet (components/GuestPostSheet, review A2). Moved here from AccessScreen as it
 * was; only what happens once a session exists is the caller's (`onSignedIn`).
 *
 * The number is the key: the server already knows whether it has an account for it, so the code is asked for as a
 * returning member first and, if there is no such account, the birth date is asked before a code is texted, so
 * nobody under MIN_SIGNUP_AGE gets an account, or a text, at all. The server checks the date again and decides.
 */

export type SignInStage = 'number' | 'birth' | 'code' | 'whatsapp';
export type SignInDoor = 'signin' | 'signup';

export function useSignInFlow({ onSignedIn }: { onSignedIn: (via: 'code' | 'whatsapp') => Promise<void> }) {
  const { celebrate, flash } = useActions();
  const { requestCode, verifyCode, startWhatsApp, whatsAppStatus, finishWhatsApp } = useAuth();

  const [stage, setStage] = useState<SignInStage>('number');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  // Only set while the server is in test mode and returns the code; empty when it goes by SMS.
  const [devCode, setDevCode] = useState('');
  const [dob, setDob] = useState<BirthDateParts>(EMPTY_BIRTH_DATE);
  const [birth, setBirth] = useState<Date | null>(null);
  const [turnedAway, setTurnedAway] = useState(false);
  // This device has seen an under-age answer (lib/ageLock.ts): the birth step shows the refusal, not a date field.
  const [ageLocked, setAgeLocked] = useState(false);
  // Whether a refusal happened while signed in (after the code), so Contact support must sign out first.
  const refusedSignedIn = useRef(false);
  useEffect(() => {
    let live = true;
    void ageLock.isLocked().then((l) => live && l && setAgeLocked(true));
    return () => {
      live = false;
    };
  }, []);
  // Which door the server let us through. Decided when the code is sent and
  // reused to verify it, because only 'signup' may create an account.
  const [door, setDoor] = useState<SignInDoor>('signin');
  const [busy, setBusy] = useState(false);
  // This sign-up goes through "Support fixed my birth date", not a typed date.
  const viaFix = useRef(false);

  // The server refuses a second code within 60 seconds; count it down here
  // rather than letting a tap meet that refusal.
  const [resendAt, setResendAt] = useState(0);

  const phoneRef = useRef<TextInputInstance>(null);
  const codeRef = useRef<TextInputInstance>(null);

  // WhatsApp sign-in (plan S.6). The secret stays in this ref and is the only way to poll for the session.
  const waSession = useRef<WhatsAppStart | null>(null);
  const [waInfo, setWaInfo] = useState<WhatsAppStart | null>(null);
  const [waBusy, setWaBusy] = useState(false);
  const waStarting = useRef(false);
  const waInFlight = useRef(false);
  const waFinishing = useRef(false);
  // The birth-date step was reached from WhatsApp: only the last four digits of the number are known here.
  const [waBirth, setWaBirth] = useState(false);
  const [waLast4, setWaLast4] = useState<string | null>(null);
  const stageRef = useRef<SignInStage>('number');
  stageRef.current = stage;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      waSession.current = null;
    };
  }, []);

  const numberReady = isReadyMobile(phone);
  const complete = otp.length === 6;

  // A code is on its way: show where to type it.
  const codeSent = (used: SignInDoor, result: { devCode?: string }) => {
    setDoor(used);
    setStage('code');
    setOtp('');
    accepted.current = false;
    setResendAt(Date.now() + 60_000);
    // A test project hands the code back. It is shown in a box to be typed, not filled in.
    setDevCode(result.devCode ?? '');
    flash(result.devCode ? 'Test code shown below' : `Code sent to +91 ${spacedMobile(phone)}`);
    setTimeout(() => codeRef.current?.focus(), 250);
  };

  // Back to the number step, forgetting the WhatsApp attempt (the server row just runs out).
  const cancelWa = () => {
    waSession.current = null;
    forgotPassword.clear();
    setWaInfo(null);
    setWaBirth(false);
    setWaLast4(null);
    setStage('number');
  };

  const openWa = () => {
    const link = waSession.current?.waLink;
    if (link) void Linking.openURL(link).catch(() => flash('Could not open WhatsApp'));
  };

  // Tap "Continue with WhatsApp": get the message, open WhatsApp with it typed, and wait here. `forgot`: the same proof,
  // on the way to a new password (lib/forgotPassword).
  const startWa = async ({ forgot = false }: { forgot?: boolean } = {}) => {
    if (waStarting.current) return;
    if (forgot) forgotPassword.mark();
    else forgotPassword.clear();
    waStarting.current = true;
    setWaBusy(true);
    try {
      const s = await startWhatsApp();
      waSession.current = s;
      setWaInfo(s);
      setWaBirth(false);
      setStage('whatsapp');
      void Linking.openURL(s.waLink).catch(() => flash('Could not open WhatsApp. Tap Open WhatsApp again.'));
    } catch (e) {
      forgotPassword.clear();
      flash(e instanceof Error ? e.message : 'Could not start WhatsApp sign-in');
    } finally {
      waStarting.current = false;
      setWaBusy(false);
    }
  };

  // One look at the server: did the message arrive?
  const waFailures = useRef(0);
  const checkWa = async () => {
    const s = waSession.current;
    if (!s || !shouldPoll({ stageOpen: stageRef.current === 'whatsapp', inFlight: waInFlight.current, mounted: mounted.current })) return;
    waInFlight.current = true;
    try {
      const step = nextWaStep(await whatsAppStatus(s.ref, s.secret));
      waFailures.current = 0;
      // Cancelled (or the screen closed) while the answer was on its way: drop it.
      if (waSession.current !== s || !mounted.current) return;
      if (step.kind === 'expired') {
        flash(step.message);
        cancelWa();
      } else if (step.kind === 'ask-birth' && forgotPassword.pending()) {
        // They came for an account they already have: never make a new one here.
        flash('No TaskDrop account uses that WhatsApp number. Try your Google email.');
        cancelWa();
      } else if (step.kind === 'ask-birth') {
        setWaLast4(step.phoneLast4);
        setWaBirth(true);
        setStage('birth');
      } else if (step.kind === 'signed-in') {
        waSession.current = null;
        celebrate(step.isNew ? 'Number verified' : 'Welcome back');
        await onSignedIn('whatsapp');
      }
    } catch (e) {
      if (waSession.current !== s || !mounted.current) return;
      if (e instanceof AuthError) {
        // The server will not take this attempt any more ("Start again"): say so and go back.
        flash(e.message);
        cancelWa();
      } else if (++waFailures.current === 1) {
        // A dropped connection: keep waiting, say it once.
        flash(e instanceof Error ? e.message : 'Could not check yet. Still trying.');
      }
    } finally {
      waInFlight.current = false;
    }
  };

  // Ask every 2.5 s while the waiting step is open, and straight away when the person comes back from WhatsApp.
  useEffect(() => {
    if (stage !== 'whatsapp') return;
    waFailures.current = 0;
    const id = setInterval(() => void checkWa(), WA_POLL_MS);
    const off = onBackInFront(() => void checkWa());
    return () => {
      clearInterval(id);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  // The new account's age answer: the date typed before it existed, or (null, a locked device) what support corrected.
  const answerAge = (date: Date | null) => (date ? recordBirthDate(date) : claimSupportFix()).catch(() => null);

  // After the birth date: make the account for the verified WhatsApp number.
  const finishWa = async (date: Date | null) => {
    const s = waSession.current;
    if (!s || waFinishing.current) return;
    waFinishing.current = true;
    setBusy(true);
    try {
      await finishWhatsApp(s.ref, s.secret);
      waSession.current = null;
      if ((await answerAge(date)) === 'blocked') {
        // Signed out on OK: signing out now would reset to the splash and hide the message.
        refusedSignedIn.current = true;
        setAgeLocked(true);
        setTurnedAway(true);
        return;
      }
      celebrate('Number verified');
      await onSignedIn('whatsapp');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not finish signing in');
      // The server will not take this attempt any more: start over from the number step.
      if (e instanceof AuthError) cancelWa();
    } finally {
      waFinishing.current = false;
      setBusy(false);
    }
  };

  /**
   * Ask as a returning member first. "No account" means a new person: ask
   * when they were born, then ask again as one. The reverse ("already
   * exists") can only happen if the number was registered a moment ago, and
   * is handled the same way.
   */
  const sendCode = async () => {
    if (!numberReady) return flash('Enter a 10-digit mobile number');
    setBusy(true);
    try {
      let used: SignInDoor = stage === 'code' ? door : 'signin';
      let result: { devCode?: string };
      try {
        result = await requestCode(phone, used);
      } catch (e) {
        if (!(e instanceof AuthError) || !(e.noAccount || e.accountExists)) throw e;
        used = e.noAccount ? 'signup' : 'signin';
        if (used === 'signup' && !birth) {
          setStage('birth');
          return;
        }
        result = await requestCode(phone, used);
      }
      codeSent(used, result);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send a code');
    } finally {
      setBusy(false);
    }
  };

  /**
   * The birth date, checked here before any code is sent. The server checks
   * it again once the account exists, and has the final say.
   */
  const confirmBirth = async () => {
    // A second tap while the code is being sent would ask again and get the one-a-minute refusal.
    if (busy) return;
    const date = parseBirthDate(dob.day, dob.month, dob.year);
    if (!date) return flash('Enter a real date of birth');
    // Once an under-age date is typed on this device, no later date is taken here (owner, 3 Dec 2026).
    const step = birthStep(ageLocked || (await ageLock.isLocked()), ageOn(date), MIN_SIGNUP_AGE);
    if (step === 'locked') return setAgeLocked(true);
    if (step === 'under') {
      await ageLock.lock();
      setAgeLocked(true);
      refusedSignedIn.current = false;
      setTurnedAway(true);
      return;
    }
    setBirth(date);
    viaFix.current = false;
    await afterBirth(date);
  };

  /**
   * "Support fixed my birth date" on a locked device: prove the number first, with no date typed here. The server then
   * says whether support corrected it; when not, the new account is deleted again and the refusal shows.
   */
  const supportFixed = async () => {
    if (busy) return;
    viaFix.current = true;
    await afterBirth(null);
  };

  const afterBirth = async (date: Date | null) => {
    if (waBirth) return finishWa(date);
    setBusy(true);
    try {
      codeSent('signup', await requestCode(phone, 'signup'));
    } catch (e) {
      if (e instanceof AuthError && e.accountExists) setStage('number');
      flash(e instanceof Error ? e.message : 'Could not send a code');
    } finally {
      setBusy(false);
    }
  };

  // Six digits can only mean one thing, so submit rather than waiting for a
  // tap. The guard is a ref, not state: a code is single-use, so two in-flight
  // verifies mean the second one always fails.
  const verifying = useRef(false);
  // Set once a code has been accepted. The code stays typed in the box while the app moves on, so
  // without this the effect below fired a second verify when `busy` flipped back, and the server
  // answered "Request a code first" on top of Home (P1-7). Cleared when a new code is sent.
  const accepted = useRef(false);
  // Website: Chrome on Android can fill the code from the SMS with one tap (WebOTP); the effect below then
  // verifies it. Stops when the code step closes. Does nothing in the apps.
  useEffect(() => {
    if (stage !== 'code') return;
    return listenForSmsCode((code) => setOtp(code));
  }, [stage]);

  useEffect(() => {
    if (!complete || busy || verifying.current || accepted.current || stage !== 'code') return;
    verifying.current = true;
    void verify().finally(() => {
      verifying.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [complete, busy, stage]);

  // One verify at a time, whoever starts it (the auto-submit above or the button): a tap on "Verify" right after
  // the sixth digit sent the spent code again and flashed "not right" over a sign-in that worked (sweep, 2 Dec).
  const verifyInFlight = useRef(false);
  const verify = async () => {
    if (!complete) return flash('Enter all six digits');
    if (verifyInFlight.current || accepted.current) return;
    verifyInFlight.current = true;
    setBusy(true);
    try {
      await verifyCode(phone, otp, door);
      // The code is spent: nothing may submit it again, and the test-code box has done its job.
      accepted.current = true;
      setDevCode('');
      // The new account answers the question it was asked before the code. If
      // this cannot reach the server, AgeGate asks again after sign-in.
      if (door === 'signup' && (birth || viaFix.current)) {
        if ((await answerAge(viaFix.current ? null : birth)) === 'blocked') {
          // Signed out on OK: signing out now would reset to the splash and hide the message.
          refusedSignedIn.current = true;
          setAgeLocked(true);
          setTurnedAway(true);
          return;
        }
      }
      celebrate(door === 'signin' ? 'Welcome back' : 'Number verified');
      await onSignedIn('code');
    } catch (e) {
      if (e instanceof AuthError && (e.accountExists || e.noAccount)) {
        // The number changed hands between sending and verifying. Start over
        // cleanly rather than guessing.
        flash('Please ask for a new code');
        setStage('number');
        setResendAt(0);
      } else {
        flash(e instanceof Error ? e.message : 'That code is not right');
        codeRef.current?.focus();
      }
      // Clear it, or the auto-submit cannot fire again for a retry.
      setOtp('');
    } finally {
      verifyInFlight.current = false;
      setBusy(false);
    }
  };

  const editNumber = () => {
    if (waBirth) return cancelWa();
    setStage('number');
    setOtp('');
    setTimeout(() => phoneRef.current?.focus(), 200);
  };

  return {
    stage, setStage, phone, setPhone, otp, setOtp, devCode, dob, setDob, birth, turnedAway, setTurnedAway, ageLocked, refusedSignedIn,
    door, busy, resendAt, phoneRef, codeRef, waInfo, waBusy, waBirth, waLast4, numberReady, complete,
    sendCode, confirmBirth, supportFixed, verify, startWa, cancelWa, openWa, editNumber,
  };
}
