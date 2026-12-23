import { useEffect, useState } from 'react';
import { useSignOutMessage } from '../lib/useSignOutMessage';
import { canSignInWithPassword } from '../lib/signOutText';
import type React from 'react';
import {
  View,
  Text as RNText,
  Pressable,
  TextInput,
  ActivityIndicator,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { Icon } from '../components/Icon';
import { BlockedPeopleCard } from '../components/BlockedPeopleCard';
import { Badge, ConfirmDialog, Field, PrimaryButton, SwipeTabs, TopBar, UnderlineTabs } from '../components/kit';
import { nameCarriesContact } from '../lib/mask';
import { tx } from '../components/primitives';
import { useTheme, useThemeControls } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { forgetAccountOnDevice, useAuth } from '../providers/AuthProvider';
import { useMode } from '../providers/ModeProvider';
import { useSwitchMode } from '../lib/useSwitchMode';
import { getProfile, updateProfile, type Profile } from '../data/api';
import { KeyboardScrollView } from '../components/KeyboardScrollView';
import { TwoPane } from '../components/TwoPane';
import { useLayout } from '../lib/layout';
import {
  accountDeletionCheck,
  deleteMyAccount,
  endMySessions,
  type DeletionBlocker,
  changePassword,
  PasswordChangeError,
  updateProfileExtras,
  usernameAvailable,
  verificationState,
} from '../data/extras';
import { PASSWORD_MIN, passwordProblem, passwordStrength } from '../lib/passwordRules';
import { setupPush } from '../lib/push';

// Fees live on their own page (Help & support → How fees work), not in settings.
const TABS = ['You', 'Sign-in', 'App'];

/**
 * Account & settings: the handle and name people see, the password that makes
 * @username sign-in possible, what the account costs, and how the app looks.
 */
/**
 * Desktop web: a 13 px normal-case label above a 40 px bordered field (radius 10), the helper or error line under it.
 * Everywhere else this is the kit Field exactly as before.
 */
function AField({
  label,
  hint,
  error,
  style,
  left,
  ...input
}: TextInputProps & {
  label?: string;
  hint?: string;
  error?: string | null;
  style?: StyleProp<ViewStyle>;
  left?: React.ReactNode;
}) {
  const { desktop, scale } = useLayout();
  const t = useTheme();
  const u = (n: number) => n / scale;
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  if (!desktop) return <Field label={label} hint={hint} error={error} style={style} left={left} {...input} />;
  const secure = Boolean(input.secureTextEntry);
  return (
    <View style={style}>
      {label ? <RNText style={tx('600', 13, t.colors.text, { marginBottom: 6 })}>{label}</RNText> : null}
      <View
        style={{
          height: u(40),
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: u(12),
          borderRadius: 10,
          borderWidth: 1,
          borderColor: error ? t.colors.signal : focused ? t.colors.accent : t.colors.line,
          backgroundColor: t.colors.surface,
        }}
      >
        {left}
        <TextInput
          accessibilityLabel={input.accessibilityLabel ?? label}
          placeholderTextColor={t.colors.muted}
          {...input}
          secureTextEntry={secure && !shown}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={tx('400', 15, t.colors.ink, { flex: 1, padding: 0 })}
        />
        {secure ? (
          <Pressable onPress={() => setShown((v) => !v)} hitSlop={10} accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'}>
            <RNText style={tx('700', 13, t.colors.accentDeep)}>{shown ? 'Hide' : 'Show'}</RNText>
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <RNText style={tx('500', 12, t.colors.signalDeep, { marginTop: 6 })}>{error}</RNText>
      ) : hint ? (
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6, lineHeight: 17 })}>{hint}</RNText>
      ) : null}
    </View>
  );
}

/** Desktop web: a 36 px rectangle (radius 10), no glow or shadow, hugging its label. Elsewhere the kit PrimaryButton. */
function AButton({
  label,
  onPress,
  busy,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { desktop, scale } = useLayout();
  const t = useTheme();
  const u = (n: number) => n / scale;
  if (!desktop) return <PrimaryButton label={label} onPress={onPress} busy={busy} disabled={disabled} style={style} />;
  const off = disabled || busy;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(off) }}
      style={({ pressed }) => [
        {
          height: u(36),
          paddingHorizontal: u(16),
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: disabled ? t.colors.surface2 : t.colors.btn,
          opacity: pressed && !off ? 0.85 : 1,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={t.colors.onBtn} /> : <RNText style={tx('700', 14, disabled ? t.colors.muted : t.colors.onBtn)}>{label}</RNText>}
    </Pressable>
  );
}

export function AccountScreen() {
  const t = useTheme();
  // Desktop web (docs/design/desktop-web/PLAN.md, package 10): roomier cards, buttons at their natural width, the page at most 720 wide.
  const { desktop: desk, scale } = useLayout();
  const { back, go, params } = useNav();
  const { flash, celebrate } = useActions();
  const { userId, signOut, linkGoogle } = useAuth();
  const { reset } = useNav();
  const { pref, setPref } = useThemeControls();
  const { mode } = useMode();
  // Earn needs a worker profile first; this opens setup when it is missing.
  const switchMode = useSwitchMode();
  const [tab, setTab] = useState(typeof params.tab === 'number' ? params.tab : 0);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  // W2-16: names every way this person can sign back in.
  const signOutWords = useSignOutMessage(confirmSignOut, profile?.username);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [free, setFree] = useState<boolean | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwCur, setPwCur] = useState('');
  // The server asked for the current password (H30), or the account already has one.
  const [needCurrent, setNeedCurrent] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [linking, setLinking] = useState(false);
  const [verify, setVerify] = useState<{ phone: boolean; email: boolean; google: boolean; hasPassword: boolean } | null>(null);
  // Account deletion: checked first, so what is in the way shows on the card.
  const [checkingDelete, setCheckingDelete] = useState(false);
  const [blockers, setBlockers] = useState<DeletionBlocker[] | null>(null);
  const [keepsRecords, setKeepsRecords] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!userId) return;
    void getProfile(userId).then((p) => {
      setProfile(p);
      setName(p?.display_name ?? '');
      setUsername(p?.username ?? '');
    });
    void verificationState().then((v) => {
      setVerify(v);
      if (v.hasPassword) setNeedCurrent(true);
    });
  }, [userId]);

  // Check the handle as it is typed, debounced.
  useEffect(() => {
    const handle = username.trim().toLowerCase();
    if (!handle || handle === profile?.username) {
      setFree(null);
      return;
    }
    // alive: a slow answer for an earlier handle must not overwrite the answer for the one now typed (Y4).
    let alive = true;
    const id = setTimeout(() => void usernameAvailable(handle).then((ok) => alive && setFree(ok)), 350);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [username, profile?.username]);

  const handleOk = /^[a-z0-9_]{3,20}$/.test(username.trim().toLowerCase());

  // Add Google to this account. On web the page leaves and returns signed in
  // to the same account; on native this resolves once Google is linked.
  const linkGoogleAccount = async () => {
    setLinking(true);
    try {
      await linkGoogle();
      void verificationState().then(setVerify);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not link Google. Please try again.');
    } finally {
      setLinking(false);
    }
  };

  const saveProfile = async () => {
    if (!userId) return;
    if (!name.trim()) return flash('Add a display name');
    // Every account keeps a username (plan 1.18): it can be changed, not removed.
    if (!username.trim()) return flash('Pick a username first.');
    if (!handleOk) return flash('Usernames are 3–20 characters: a–z, 0–9 and _');
    if (nameCarriesContact(name) || nameCarriesContact(username)) {
      return flash('Names and usernames can’t contain a phone number or email. Contacts are shared once a task starts.');
    }
    setSavingProfile(true);
    try {
      await updateProfile(userId, { displayName: name.trim() });
      const p = await updateProfileExtras(userId, { username: username.trim() });
      setProfile(p);
      celebrate('Saved');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async () => {
    if (!profile?.username) return flash('Pick a username first — it is what you sign in with');
    if (pw !== pw2) return flash('The two passwords do not match');
    if (needCurrent && !pwCur) return flash('Enter your current password');
    setSavingPw(true);
    try {
      await changePassword(pw, needCurrent ? pwCur : undefined);
      setPw('');
      setPw2('');
      setPwCur('');
      setNeedCurrent(true);
      // The server said yes, so the "Username and password" line below is ticked from now on.
      setVerify((v) => (v ? { ...v, hasPassword: true } : v));
      // A new password should end every other sign-in: a phone that was lost or borrowed stops working.
      // This device stays signed in. If the server cannot be reached the password is still set; say so.
      const others = await endMySessions(false).then(() => true, () => false);
      // This phone's alerts belong to a sign-in too, and the change made a new one.
      void setupPush();
      celebrate(others ? 'Password set. Other devices were signed out' : 'Password set');
      if (!others) flash('Your other devices could not be signed out just now. Use “Sign out of all devices” below to do it.');
    } catch (e) {
      if (e instanceof PasswordChangeError && e.needCurrent) setNeedCurrent(true);
      flash(e instanceof Error ? e.message : 'Could not set the password');
    } finally {
      setSavingPw(false);
    }
  };

  const startDelete = async () => {
    setCheckingDelete(true);
    try {
      const res = await accountDeletionCheck();
      setBlockers(res.blockers);
      setKeepsRecords(res.keepsRecords);
      if (res.blockers.length === 0) setConfirmDelete(true);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not check your account');
    } finally {
      setCheckingDelete(false);
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      const me = userId;
      await deleteMyAccount();
      // The same device clean-up as Sign out (half-made post, drafts, templates, push memo): the next person on this
      // phone must not find what the closed account left.
      await forgetAccountOnDevice(me ?? null);
      setConfirmDelete(false);
      reset('splash');
    } catch (e) {
      setConfirmDelete(false);
      flash(e instanceof Error ? e.message : 'Could not delete your account');
    } finally {
      setDeleting(false);
    }
  };

  const card = { ...cardSurface(t, desk ? 16 : 18), padding: desk ? 20 : 15, marginTop: 14 } as const;
  // A desktop button is as wide as its label (at least 160), never the whole card.
  const deskBtn = desk ? ({ alignSelf: 'flex-start' } as const) : null;
  // Desktop: single-column fields (passwords) stop at a readable width inside the wide cards.
  const narrow = desk ? ({ maxWidth: 480 / scale } as const) : null;

  // The active tab's cards: under the tabs on a phone, beside them on a wide desktop.
  const tabBody = (
      <>
        {tab === 0 ? (
          <>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Account information</RNText>
              {/* Desktop: Display name and Username side by side; elsewhere stacked as before. */}
              <View style={desk ? { flexDirection: 'row', gap: 16, alignItems: 'flex-start' } : null}>
                <AField label="Display name" value={name} onChangeText={setName} style={{ marginTop: 14, ...(desk ? { flex: 1, minWidth: 0 } : null) }} maxLength={40} />
                <AField
                  label="Username"
                  value={username}
                  onChangeText={(v) => setUsername(v.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase().slice(0, 20))}
                  style={{ marginTop: 14, ...(desk ? { flex: 1, minWidth: 0 } : null) }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  left={<RNText style={tx('600', 15, t.colors.muted)}>@</RNText>}
                  error={username && !handleOk ? '3–20 characters: a–z, 0–9 and _' : free === false ? 'That username is taken' : null}
                  hint={free ? 'Available' : 'Your public handle, and how you sign in with a password'}
                />
              </View>
              <AButton label="Save" onPress={() => void saveProfile()} busy={savingProfile} style={{ marginTop: 16, ...(desk ? { alignSelf: 'flex-end' as const } : null) }} />
            </View>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>More about you</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>
                Bio, skills, languages and location live on your profile page.
              </RNText>
              <Pressable onPress={() => go('profileEdit')} style={{ marginTop: 12 }} accessibilityRole="button">
                <RNText style={tx('700', 13, t.colors.accentDeep)}>Edit profile ›</RNText>
              </Pressable>
            </View>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Phone and email</RNText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                <Badge label={verify?.phone ? 'Phone ✓' : 'Phone'} tone={verify?.phone ? 'accent' : 'neutral'} />
                <Badge label={verify?.email ? 'Email ✓' : 'Email'} tone={verify?.email ? 'accent' : 'neutral'} />
              </View>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10, lineHeight: 18 })}>
                These are for signing in. People choose you by your rating and the tasks you finished.
              </RNText>
            </View>
          </>
        ) : null}

        {tab === 1 ? (
          <>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Password sign-in</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>
                {profile?.username
                  ? `Set a password to sign in as @${profile.username} without an SMS code.`
                  : 'Pick a username on the You tab first — you sign in with it.'}
              </RNText>
              {needCurrent ? (
                <AField
                  label="Current password"
                  value={pwCur}
                  onChangeText={setPwCur}
                  secureTextEntry
                  style={{ marginTop: 14, ...narrow }}
                  autoCapitalize="none"
                  autoComplete="current-password"
                  hint="Forgot it? Sign out, sign in with your mobile number, then set a new one here within 15 minutes."
                />
              ) : null}
              <AField
                label="New password"
                value={pw}
                onChangeText={setPw}
                secureTextEntry
                style={{ marginTop: 14, ...narrow }}
                autoCapitalize="none"
                autoComplete="new-password"
                error={pw ? passwordProblem(pw, profile?.username) : null}
                hint={pw ? `Strength: ${passwordStrength(pw, profile?.username).label}` : `At least ${PASSWORD_MIN} characters. A few unrelated words work well.`}
              />
              <AField
                label="Confirm password"
                value={pw2}
                onChangeText={setPw2}
                secureTextEntry
                style={{ marginTop: 14, ...narrow }}
                autoCapitalize="none"
                error={pw2 && pw !== pw2 ? 'Does not match' : null}
              />
              <AButton
                label={needCurrent ? 'Change password' : 'Set password'}
                onPress={() => void savePassword()}
                busy={savingPw}
                disabled={!profile?.username || passwordProblem(pw, profile?.username) !== null || pw !== pw2 || (needCurrent && !pwCur)}
                style={{ marginTop: 16, ...deskBtn }}
              />
            </View>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Sign-in methods</RNText>
              <View style={{ gap: 8, marginTop: 10 }}>
                <RNText style={tx('400', 13, t.colors.text)}>{verify?.phone ? '✓' : '–'} Mobile number (SMS code)</RNText>
                <RNText style={tx('400', 13, t.colors.text)}>{verify?.google ? '✓' : '–'} Google</RNText>
                <RNText style={tx('400', 13, t.colors.text)}>{canSignInWithPassword(profile?.username, verify?.hasPassword) ? '✓' : '–'} Username and password</RNText>
              </View>
              {verify && !verify.google ? (
                <AButton
                  label="Link Google"
                  onPress={() => void linkGoogleAccount()}
                  busy={linking}
                  style={{ marginTop: 14, ...deskBtn }}
                />
              ) : null}
            </View>
            <Pressable
              onPress={() => setConfirmSignOut(true)}
              accessibilityRole="button"
              style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Icon name="logout" size={18} color={t.colors.signal} />
              <RNText style={tx('700', 14, t.colors.signalDeep)}>Sign out on this device</RNText>
            </Pressable>
            <Pressable
              onPress={() => setConfirmSignOutAll(true)}
              accessibilityRole="button"
              accessibilityHint="Signs you out on every phone and browser"
              style={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Icon name="logout" size={18} color={t.colors.signal} />
              <RNText style={tx('700', 14, t.colors.signalDeep)}>Sign out of all devices</RNText>
            </Pressable>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Delete account</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>
                Deleting your account removes everything: your profile, posts, chats, City Hunt finds, goals and saved items.
                It also removes your photo, location, saved payout details and sign-in methods, and signs you out
                everywhere. Payment records are kept as the law requires. This can’t be undone.
              </RNText>
              {blockers && blockers.length > 0 ? (
                <View style={{ marginTop: 12, gap: 8 }} accessibilityLiveRegion="polite">
                  <RNText style={tx('700', 13, t.colors.ink)}>Before you can delete your account:</RNText>
                  {blockers.map((b) => (
                    <RNText key={b.code} style={tx('400', 13, t.colors.text, { lineHeight: 19 })}>
                      • {b.message}
                    </RNText>
                  ))}
                </View>
              ) : null}
              <Pressable
                onPress={() => void startDelete()}
                disabled={checkingDelete}
                accessibilityRole="button"
                accessibilityState={{ busy: checkingDelete }}
                style={({ pressed }) => ({ marginTop: 14, opacity: pressed || checkingDelete ? 0.6 : 1 })}
              >
                <RNText style={tx('700', 14, t.colors.signalDeep)}>
                  {checkingDelete ? 'Checking…' : blockers && blockers.length > 0 ? 'Check again' : 'Delete my account…'}
                </RNText>
              </Pressable>
            </View>
          </>
        ) : null}

        {tab === 2 ? (
          <>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Theme</RNText>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                {(['system', 'light', 'dark'] as const).map((p) => (
                  <Pressable
                    key={p}
                    onPress={() => setPref(p)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: pref === p }}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: pref === p ? t.colors.accent : t.colors.line,
                      backgroundColor: pref === p ? t.colors.accentSoft : 'transparent',
                      alignItems: 'center',
                    }}
                  >
                    <RNText style={tx('600', 13, pref === p ? t.colors.ink : t.colors.muted)}>
                      {p === 'system' ? 'System' : p === 'light' ? 'Light' : 'Dark'}
                    </RNText>
                  </Pressable>
                ))}
              </View>
            </View>
            {/* Review fix B12: what reaches the phone, and task alerts for work. */}
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Notifications</RNText>
              <Pressable
                onPress={() => go('notificationSettings')}
                accessibilityRole="button"
                testID="account-notification-settings"
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingVertical: 13,
                  marginTop: 4,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View style={{ flex: 1 }}>
                  <RNText style={tx('600', 14, t.colors.ink)}>Notification settings</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>What reaches your phone, and task alerts</RNText>
                </View>
                <Icon name="chevronRight" size={16} color={t.colors.muted} />
              </Pressable>
            </View>
            <View style={card}>
              <Pressable
                onPress={() => go('privacyData')}
                accessibilityRole="button"
                testID="account-privacy-data"
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 44, opacity: pressed ? 0.7 : 1 })}
              >
                <View style={{ flex: 1 }}>
                  <RNText style={tx('800', 15, t.colors.ink)}>Privacy & data</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>What you agreed to, your data, and a nominee</RNText>
                </View>
                <Icon name="chevronRight" size={16} color={t.colors.muted} />
              </Pressable>
            </View>
            <View style={card}>
              <RNText style={tx('800', 15, t.colors.ink)}>Mode</RNText>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                {(['poster', 'worker'] as const).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => void switchMode(m)}
                    accessibilityRole="button"
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: mode === m ? t.colors.accent : t.colors.line,
                      backgroundColor: mode === m ? t.colors.accentSoft : 'transparent',
                      alignItems: 'center',
                    }}
                  >
                    <RNText style={tx('600', 13, mode === m ? t.colors.ink : t.colors.muted)}>
                      {m === 'poster' ? 'Hire' : 'Earn'}
                    </RNText>
                  </Pressable>
                ))}
              </View>
            </View>
            {/* A customer's spending screens, kept here on purpose rather than on the
                profile, so they aren't in front of them on every visit. */}
            {mode !== 'worker' ? (
              <View style={card}>
                <RNText style={tx('800', 15, t.colors.ink)}>Spending</RNText>
                {(
                  [
                    ['My spending and tasks', 'analytics'],
                    ['Spending insights', 'spending'],
                  ] as const
                ).map(([label, screen], i) => (
                  <Pressable
                    key={screen}
                    onPress={() => go(screen)}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: 13,
                      marginTop: i === 0 ? 4 : 0,
                      borderTopWidth: i === 0 ? 0 : 1,
                      borderTopColor: t.colors.line,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <RNText style={tx('600', 14, t.colors.ink)}>{label}</RNText>
                    <Icon name="chevronRight" size={16} color={t.colors.muted} />
                  </Pressable>
                ))}
              </View>
            ) : null}
            <BlockedPeopleCard style={card} />
          </>
        ) : null}
      </>
  );

  // Desktop: the cards stop at 720, whether the tabs are beside them or above them.
  const body = desk ? <View style={{ maxWidth: 1040 / scale }}>{tabBody}</View> : tabBody;

  return (
    <Screen padded={false}>
      <TopBar title="Account & settings" onBack={back} />
      <TwoPane
        inset={20}
        width={240}
        left={<View style={{ paddingTop: 14 }}><UnderlineTabs vertical tabs={TABS} active={tab} onPick={setTab} /></View>}
        right={body}
        single={
          <>
            <UnderlineTabs tabs={TABS} active={tab} onPick={setTab} />
            <SwipeTabs index={tab} count={TABS.length} onChange={setTab}>
            <KeyboardScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
              {body}
            </KeyboardScrollView>
            </SwipeTabs>
          </>
        }
      />
      <ConfirmDialog
        visible={confirmSignOut}
        danger
        icon="logout"
        title="Sign out of TaskDrop?"
        message={signOutWords}
        confirmLabel="Sign out"
        cancelLabel="Stay signed in"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          void signOut().finally(() => reset('splash'));
        }}
      />
      <ConfirmDialog
        visible={confirmSignOutAll}
        danger
        busy={signingOutAll}
        icon="logout"
        title="Sign out of all devices?"
        message="Every phone and browser signed in to your account is signed out, including this one. Use this if a phone is lost or someone else has used your account. Your tasks and money stay safe."
        confirmLabel="Sign out everywhere"
        cancelLabel="Stay signed in"
        onCancel={() => setConfirmSignOutAll(false)}
        onConfirm={() => {
          setSigningOutAll(true);
          void endMySessions(true)
            .then(() => signOut({ everywhere: true }).finally(() => reset('splash')))
            .catch((e) => flash(e instanceof Error ? e.message : 'Could not sign you out everywhere. Try again.'))
            .finally(() => {
              setSigningOutAll(false);
              setConfirmSignOutAll(false);
            });
        }}
      />
      <ConfirmDialog
        visible={confirmDelete}
        danger
        busy={deleting}
        icon="close"
        title="Delete your account for good?"
        message={
          'Deleting your account removes everything: your profile, posts, chats, City Hunt finds, goals and saved items. This can’t be undone. You’re signed out on every device. ' +
          (keepsRecords
            ? 'Payment records are kept as the law requires, shown as “Deleted user”. '
            : '') +
          'Signing in again with the same number or Google account starts a new, empty account.'
        }
        confirmLabel="Delete account"
        cancelLabel="Keep my account"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void doDelete()}
      />
    </Screen>
  );
}
