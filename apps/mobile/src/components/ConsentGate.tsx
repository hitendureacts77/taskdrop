import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Text as RNText, View } from 'react-native';
import { Screen } from './ui';
import { PrimaryButton } from './kit';
import { tx } from './primitives';
import { TickBox } from './TickBox';
import { DesktopAuthFrame } from './DesktopAuthFrame';
import { DesktopSetupPanel, useDeskMainButton, useDeskPx } from './DesktopSetupPanel';
import { useConsent } from './ConsentBanner';
import { useGuestSheetOpen } from './UsernameGate';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, type ScreenName } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import { useLayout } from '../lib/layout';
import { linkTo } from '../lib/webLink';
import { writeConsent } from '../lib/consent';
import { messageOf } from '../lib/errors';
import { company } from '../legal/company';
import { AGREE_DATA, AGREE_TERMS, NOTICE_POINTS } from '../lib/privacyNotice';
import { agreeToNotice, noticeAgreed, syncCrashChoice } from '../data/privacy';

/** The way in, and the pages the notice links to. */
const OPEN: ScreenName[] = ['splash', 'welcome', 'signup', 'copyright', 'terms', 'privacy', 'support', 'refunds', 'shipping', 'contact-us'];

/** How long the app waits for the answer before it opens anyway: a hung request must never leave an empty screen. */
const WAIT_MS = 4_000;

/**
 * Everyone signed in says yes to the sign-up notice once, whichever way they signed in, and again when the notice changes
 * (lib/privacyNotice.ts). The answer is stored on the server (migration 442). If the server cannot be asked, or is slow, the app
 * opens, and it is asked again on the next screen. Sits inside AgeGate, so the age question always comes first.
 */
export function ConsentGate({ children }: { children: React.ReactNode }) {
  const { userId, signOut } = useAuth();
  const { screen } = useNav();
  const sheetOpen = useGuestSheetOpen();
  const { desktop } = useLayout();
  const crash = useConsent();
  // Kept with the account it is about: after a switch of account the earlier answer never counts.
  const [answer, setAnswer] = useState<{ user: string; status: 'ok' | 'needed' | 'unreachable' } | null>(null);
  const status = answer && answer.user === userId ? answer.status : 'loading';

  const retry = status === 'unreachable' ? screen : null;
  useEffect(() => {
    if (!userId) return;
    let live = true;
    noticeAgreed(userId)
      .then((ok) => live && setAnswer({ user: userId, status: ok ? 'ok' : 'needed' }))
      .catch(() => live && setAnswer({ user: userId, status: 'unreachable' }));
    const timer = setTimeout(() => setAnswer((a) => (a?.user === userId ? a : { user: userId, status: 'unreachable' })), WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [userId, retry]);

  useEffect(() => {
    if (userId && crash && status === 'ok') void syncCrashChoice(userId, crash);
  }, [userId, crash, status]);

  if (!userId || status === 'ok' || status === 'unreachable' || OPEN.includes(screen)) return <>{children}</>;
  // A guest's post sheet signs in over the task: the notice waits until it closes, as the age question does.
  if (sheetOpen) return <>{children}</>;
  if (status === 'loading') return <Screen padded={false}>{null}</Screen>;
  const page = <Notice onAgreed={() => setAnswer({ user: userId, status: 'ok' })} onSignOut={() => void signOut()} userId={userId} />;
  return desktop ? <DesktopAuthFrame>{page}</DesktopAuthFrame> : page;
}

function Notice({ userId, onAgreed, onSignOut }: { userId: string; onAgreed: () => void; onSignOut: () => void }) {
  const t = useTheme();
  const { go } = useNav();
  const { flash } = useActions();
  const { desktop } = useLayout();
  const u = useDeskPx();
  const deskBtn = useDeskMainButton();
  const crash = useConsent();
  const [data, setData] = useState(false);
  const [terms, setTerms] = useState(false);
  const [reports, setReports] = useState(false);
  const [busy, setBusy] = useState(false);
  const size = desktop ? u(15) : 14;

  // The website asks about crash reports in its own bar. A phone has no bar, so its choice is here, off until ticked.
  const askReports = Platform.OS !== 'web' && !crash;

  const agree = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await agreeToNotice(userId);
      if (askReports) writeConsent(reports);
      onAgreed();
    } catch (e) {
      flash(messageOf(e, 'Could not save that. Please try again.'));
      setBusy(false);
    }
  };

  const link = (label: string, path: '/terms' | '/privacy', screen: 'terms' | 'privacy') => (
    <Pressable {...linkTo(path, () => go(screen))} accessibilityRole="link" style={{ minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' }}>
      <RNText style={tx('700', size - 1, t.colors.accentDeep)}>{label}</RNText>
    </Pressable>
  );

  const body = (
    <>
      <RNText
        accessibilityRole="header"
        style={tx('800', desktop ? u(32) : 28, t.colors.ink, { letterSpacing: desktop ? -u(0.7) : -1, lineHeight: desktop ? u(38) : 34 })}
      >
        Your data on TaskDrop
      </RNText>
      <RNText style={tx('400', size, t.colors.muted, { marginTop: 8, lineHeight: size * 1.5 })}>
        {company.entity.trim().toLowerCase() === 'taskdrop' ? 'We use:' : `TaskDrop is run by ${company.entity}. We use:`}
      </RNText>
      <View style={{ marginTop: 12, gap: 10 }}>
        {NOTICE_POINTS.map((p) => (
          <View key={p.data}>
            <RNText style={tx('700', size, t.colors.ink, { lineHeight: size * 1.4 })}>{p.data}</RNText>
            <RNText style={tx('400', size - 1, t.colors.muted, { lineHeight: size * 1.4 })}>{p.why}</RNText>
          </View>
        ))}
      </View>
      <RNText style={tx('400', size - 1, t.colors.muted, { marginTop: 14, lineHeight: size * 1.5 })}>
        See, correct or delete your data any time in Account & settings, Privacy & data. If we do not settle a complaint, you can go to the
        Data Protection Board of India.
      </RNText>
      <View style={{ marginTop: 16, gap: 6 }}>
        <TickBox checked={data} onChange={setData} label={AGREE_DATA} size={size}>
          {link('Read the Privacy Policy', '/privacy', 'privacy')}
        </TickBox>
        <TickBox checked={terms} onChange={setTerms} label={AGREE_TERMS} size={size}>
          {link('Read the Terms', '/terms', 'terms')}
        </TickBox>
        {askReports ? <TickBox checked={reports} onChange={setReports} label="Send crash reports to help fix problems (optional)" size={size} /> : null}
      </View>
    </>
  );
  const signOutLink = (
    <Pressable onPress={onSignOut} accessibilityRole="button" style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
      <RNText style={tx('700', size, t.colors.muted)}>Sign out</RNText>
    </Pressable>
  );
  const button = (
    <PrimaryButton
      label="Agree and continue"
      onPress={() => void agree()}
      busy={busy}
      disabled={!data || !terms}
      style={desktop ? deskBtn : { marginTop: 18, borderRadius: 999 }}
    />
  );

  if (desktop) {
    return (
      <DesktopSetupPanel bare actions={<>{button}{signOutLink}</>}>
        {body}
      </DesktopSetupPanel>
    );
  }
  return (
    <Screen padded={false}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 22, paddingTop: 36 }}>
        {body}
        {button}
        {signOutLink}
      </ScrollView>
    </Screen>
  );
}
