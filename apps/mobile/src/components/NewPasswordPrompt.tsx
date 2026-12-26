import { useEffect, useState } from 'react';
import { Text as RNText } from 'react-native';
import { getProfile } from '../data/api';
import { PasswordChangeError, changePassword } from '../data/extras';
import { forgotPassword } from '../lib/forgotPassword';
import { PASSWORD_MIN, passwordProblem, passwordStrength } from '../lib/passwordRules';
import { GATE_FREE_SCREENS, hasUsername } from '../lib/username';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { useTheme } from '../providers/ThemeProvider';
import { BottomSheet, Field, PrimaryButton } from './kit';
import { tx } from './primitives';

/**
 * The second half of "Forgot password?": WhatsApp or Google has just signed the person in, so they pick a new password
 * here, without the old one. The server decides whether this sign-in is fresh enough (functions/password-auth).
 */
export function NewPasswordPrompt() {
  const t = useTheme();
  const { session } = useAuth();
  const { screen } = useNav();
  const { celebrate, flash } = useActions();
  const userId = session?.user.id ?? null;
  const [username, setUsername] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) {
      setUsername(null);
      setPassword('');
      setProblem(null);
      return;
    }
    if (!forgotPassword.pending()) return;
    let alive = true;
    void getProfile(userId)
      .then((p) => {
        if (!alive || !forgotPassword.pending()) return;
        if (hasUsername(p)) return setUsername(p?.username ?? null);
        // A Google email that was not used here before: there is no password to replace.
        forgotPassword.clear();
        flash('That sign-in has no username yet, so there is no password to reset.');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, screen, flash]);

  const close = () => {
    setUsername(null);
    setPassword('');
    setProblem(null);
    forgotPassword.finish();
  };

  const save = async () => {
    if (busy) return;
    const wrong = passwordProblem(password, username);
    if (wrong) return setProblem(wrong);
    setBusy(true);
    try {
      await changePassword(password);
      close();
      celebrate('New password saved');
    } catch (e) {
      if (e instanceof PasswordChangeError && e.saved) {
        close();
        flash(e.message);
        return;
      }
      setProblem(
        e instanceof PasswordChangeError && e.needCurrent
          ? !forgotPassword.pending()
            ? 'That took too long. Sign out, then tap Forgot password? again.'
            : 'This account needs its current password too. Contact support and we will help you.'
          : e instanceof Error
            ? e.message
            : 'Could not save the password. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={username !== null && !GATE_FREE_SCREENS.includes(screen)}
      onClose={close}
      title="Choose a new password"
      subtitle={`For @${username ?? ''}`}
      footer={<PrimaryButton label="Save and continue" onPress={() => void save()} busy={busy} />}
    >
      <Field
        label="New password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setProblem(null);
        }}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        returnKeyType="go"
        onSubmitEditing={() => void save()}
        error={problem}
        hint={password && !passwordProblem(password, username) ? `Strength: ${passwordStrength(password, username).label}` : `At least ${PASSWORD_MIN} characters. A few unrelated words work well.`}
      />
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 12, lineHeight: 18 })}>Your other devices will be signed out.</RNText>
    </BottomSheet>
  );
}
