import { useCallback, useEffect } from 'react';
import { View } from 'react-native';
import { useLayout } from '../lib/layout';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { useMode } from '../providers/ModeProvider';
import { saveIntroSeen } from '../lib/intro';
import { introMode } from '../lib/introRoute';
import { walkSeenKey, walkSideFor, type WalkSide } from '../lib/walkthrough';
import { DemoIntroLazy as DemoIntro } from '../components/DemoIntroLazy';

/**
 * "How TaskDrop works": the demo videos (DemoIntro), the same flow everywhere. It opens by itself once for each person
 * on Home (WalkthroughHost: a guest, and an account's first sign-in on this device), and again from every "?", Profile,
 * the account menu and the sign-in page's link (`replay`). It never comes before the sign-in page, and Skip or the end
 * goes straight back to where the person was: no extra pages (owner, 6 Dec 2026).
 */
export function IntroScreen() {
  const layout = useLayout();
  const wide = layout.desktop || layout.tablet;
  const { reset, back, params } = useNav();
  const { session, userId, guest } = useAuth();
  const { mode: appMode, setMode } = useMode();
  const mode = introMode({ replay: Boolean(params.replay), signedIn: Boolean(session) });
  const side = walkSideFor(params.side, mode === 'first' ? 'poster' : appMode);
  // Remembered for this person (an account, or the guest), and only once it is really on screen: on a phone the
  // auto-open can be dropped while the native stack is not mounted yet, and it must then try again.
  const seenKey = walkSeenKey({ userId, guest: guest || mode === 'first' });
  useEffect(() => {
    void saveIntroSeen(seenKey);
  }, [seenKey]);

  const leave = useCallback(() => {
    if (mode === 'first') {
      // Nobody is in yet: the sign-in page, whose "Look around first" asks the 18+ question (H68).
      reset('welcome');
    } else {
      back();
    }
  }, [mode, reset, back]);

  // Watched to the end: the app is on the side just watched. (On the sign-in page there is no side yet.)
  const done = useCallback(
    (s: WalkSide) => {
      if (params.from !== 'signin') setMode(s === 'earn' ? 'worker' : 'poster');
      leave();
    },
    [params.from, setMode, leave],
  );

  const demo = <DemoIntro side={side} onSkip={leave} onDone={done} />;
  // Desktop and tablet: the portrait video sits in a phone-shaped column in the middle of a dark page.
  if (!wide) return demo;
  return (
    <View style={{ flex: 1, backgroundColor: '#0B0D0F', alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 460 }}>{demo}</View>
    </View>
  );
}
