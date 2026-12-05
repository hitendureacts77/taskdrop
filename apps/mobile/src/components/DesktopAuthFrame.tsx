import { useState } from 'react';
import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useLayout } from '../lib/layout';
import { useNav } from '../providers/NavProvider';
import { desktopUi, onHero } from '../theme';
import { HeroBackground } from './Hero';
import { Drop } from './Ripples';
import { tx } from './primitives';
import { LandingArt } from './landing/LandingArt';
import { LiveStrip, useLiveCounts } from './LiveStrip';

/**
 * Desktop web, before sign-in (W1, task 1.21 rows X and W; professional pass, task 1.27): the brand on the left, the
 * app's own sign-in screen on the right on a plain full-height panel. The sign-in screen places its own 400 px column;
 * the other screens drawn here (the public pages, the age check, picking a username) sit in a 440 px column.
 *
 * The brand half (task 1.27, canvas artboard "Sign-in"): the logo, one 48 px headline on two lines, one paragraph, the
 * live numbers on the sign-in page (only when they are real, components/LiveStrip), the picture filling the middle and
 * the three moves in one row at the foot. Sizes are screen px (`u`, the page is zoomed on a desktop). The picture is
 * drawn at a fixed design height and scaled to the room that is left, so the text never shrinks and nothing overlaps
 * from 1280x650 to 1920x1080.
 */
const STEPS = ['Say it', 'Get offers', 'Pay when it’s done'];

/** Below this window height (screen px) the brand half uses its tighter spacing. */
const SHORT_HEIGHT = 760;

/** The picture's design height (layout px) and how far it may scale either way. */
const ART_H = 340;
const ART_MIN_SCALE = 0.8;
const ART_MAX_SCALE = 1.2;

/**
 * The picture, scaled as one piece to the box it is given: never below ART_MIN_SCALE (it lays itself out more
 * compactly instead) and never above ART_MAX_SCALE. It always fills the box's width.
 */
function FittedArt() {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const s = box ? Math.max(ART_MIN_SCALE, Math.min(ART_MAX_SCALE, box.h / ART_H)) : 1;
  const innerW = box ? box.w / s : 0;
  const innerH = box ? box.h / s : 0;
  return (
    <View style={{ flex: 1, minHeight: 0 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {box && box.h > 40 ? (
        <View
          style={{
            position: 'absolute',
            width: innerW,
            height: innerH,
            left: (box.w - innerW) / 2,
            top: (box.h - innerH) / 2,
            transform: [{ scale: s }],
          }}
        >
          <LandingArt />
        </View>
      ) : null}
    </View>
  );
}

export function DesktopAuthFrame({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const { screen } = useNav();
  const layout = useLayout();
  // Screen px to layout px (the page is zoomed on a desktop).
  const u = (n: number) => n / layout.scale;
  const short = layout.height * layout.scale < SHORT_HEIGHT;
  const signIn = screen === 'welcome' || screen === 'signup';
  // The sign-in page places its own column; the splash fills the whole panel (no boxed dark card in a column).
  const ownPanel = signIn || screen === 'splash';
  // Review I2: real numbers under the paragraph, on the sign-in page only (nothing shows until they are real).
  const live = useLiveCounts();
  const gap = u(short ? 16 : 28);
  const head = short ? 40 : 48;
  // The brand half is always the jade gradient, in both themes.
  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: t.colors.bg }}>
      <View style={{ flex: 1, overflow: 'hidden' }}>
        <HeroBackground radius={0} />
        <View style={{ flex: 1, minHeight: 0, paddingHorizontal: u(56), paddingTop: u(short ? 28 : 44), paddingBottom: u(short ? 24 : 40) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: u(8) }}>
            <Drop size={u(30)} fill={onHero.text} tick={t.colors.heroMid} />
            <RNText style={tx('800', u(24), onHero.text, { letterSpacing: -u(0.8) })}>
              taskdrop<RNText style={tx('800', u(24), onHero.text)}>.</RNText>
            </RNText>
          </View>

          <RNText
            accessibilityRole="header"
            style={tx('800', u(head), onHero.text, { letterSpacing: -u(head * 0.03), lineHeight: u(head * 1.08), marginTop: gap, maxWidth: u(560) })}
          >
            Drop a task.{'\n'}Watch it ripple.
          </RNText>
          <RNText style={tx('500', u(18), 'rgba(255,255,255,0.86)', { marginTop: u(12), lineHeight: u(27), maxWidth: u(480) })}>
            Ask for anything. Someone gets it done for you, nearby or online.
          </RNText>
          {signIn ? <LiveStrip data={live} desk slim={short} style={{ marginTop: u(short ? 14 : 20), maxWidth: u(480) }} /> : null}

          {/* The picture swaps between the ripple map and the real app; it takes the height that is left. */}
          <View style={{ flex: 1, minHeight: 0, marginTop: gap }}>
            <FittedArt />
          </View>

          <View accessibilityRole="list" style={{ flexDirection: 'row', alignItems: 'center', gap: u(16), marginTop: gap }}>
            {STEPS.map((label, i) => (
              <View key={label} accessibilityRole="listitem" style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: u(10) }}>
                <View style={{ width: u(28), height: u(28), borderRadius: u(14), backgroundColor: onHero.text, alignItems: 'center', justifyContent: 'center' }}>
                  <RNText style={tx('800', u(13), t.colors.heroMid)}>{i + 1}</RNText>
                </View>
                <RNText numberOfLines={1} style={tx('700', u(15), onHero.text, { flexShrink: 1 })}>
                  {label}
                </RNText>
              </View>
            ))}
          </View>
        </View>
      </View>

      <View style={{ flex: 1, backgroundColor: t.colors.surface }}>
        {ownPanel ? (
          children
        ) : (
          <View style={{ flex: 1, width: '100%', maxWidth: u(desktopUi.formMaxWidth) + 2 * u(32), alignSelf: 'center', paddingHorizontal: u(32), paddingVertical: u(short ? 16 : 32) }}>
            {children}
          </View>
        )}
      </View>
    </View>
  );
}
