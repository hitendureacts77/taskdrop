'use no memo';
/**
 * The four Android home-screen widgets as react-native-android-widget trees (docs/design/home-widgets). Only
 * imported from the Android-only files (nativeWidgets.android.ts, taskHandler.tsx), so the web bundle and iOS never
 * load the library.
 *
 * The library draws each tree to a still image with tap areas over it; the launcher shows that image. Nothing moves
 * on the home screen: a widget is redrawn when its data changes (the mock-ups' number roll only illustrates that).
 */
import { FlexWidget, SvgWidget, TextWidget, type WidgetRepresentation } from 'react-native-android-widget';
import { WIDGET_DARK, WIDGET_LIGHT, type WidgetName, type WidgetPalette } from './palette';
import {
  EMPTY_TEXT,
  earnRowSub,
  earnSubLine,
  offersWord,
  rupeesText,
  widgetUri,
  type EarnRow,
  type EarnSnapshot,
  type HireSnapshot,
  type OfferRow,
  type WidgetSnapshot,
} from './snapshot';

// Copied into the APK by the config plugin (app.config.js); a name is the font file's name without ".ttf".
const MEDIUM = 'PlusJakartaSans_500Medium';
const SEMI = 'PlusJakartaSans_600SemiBold';
const BOLD = 'PlusJakartaSans_700Bold';

const drop = (fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 2C12 2 5 10 5 15a7 7 0 0 0 14 0C19 10 12 2 12 2z" fill="${fill}"/></svg>`;

type Tap = { clickAction: 'OPEN_APP' } | { clickAction: 'OPEN_URI'; clickActionData: { uri: string } };
const openUri = (uri: string): Tap => ({ clickAction: 'OPEN_URI', clickActionData: { uri } });
const OPEN_APP: Tap = { clickAction: 'OPEN_APP' };

function Card({ p, tap, label, children, row }: { p: WidgetPalette; tap: Tap; label: string; children: unknown; row?: boolean }) {
  return (
    <FlexWidget
      {...tap}
      accessibilityLabel={label}
      style={{
        width: 'match_parent',
        height: 'match_parent',
        backgroundColor: p.bg,
        borderRadius: 28,
        padding: 18,
        flexDirection: row ? 'row' : 'column',
        justifyContent: row ? 'flex-start' : 'space-between',
      }}
    >
      {children}
    </FlexWidget>
  );
}

function Label({ text, color }: { text: string; color: `#${string}` }) {
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
      <SvgWidget svg={drop(color)} style={{ width: 14, height: 14, marginRight: 6 }} />
      <TextWidget text={text} maxLines={1} style={{ fontSize: 13, fontFamily: SEMI, color }} />
    </FlexWidget>
  );
}

const Big = ({ text, p }: { text: string; p: WidgetPalette }) => (
  <TextWidget text={text} maxLines={1} style={{ fontSize: 36, fontFamily: BOLD, color: p.ink, letterSpacing: -1.2 }} />
);

const Sub = ({ text, color, font = MEDIUM }: { text: string; color: `#${string}`; font?: string }) => (
  <TextWidget text={text} maxLines={1} truncate="END" style={{ fontSize: 13, fontFamily: font, color }} />
);

/** An empty state's words: one or two short lines. */
const Message = ({ text, p }: { text: string; p: WidgetPalette }) => (
  <TextWidget text={text} maxLines={2} truncate="END" style={{ fontSize: 15, fontFamily: SEMI, color: p.ink, lineHeight: 20 }} />
);

// --------------------------------------------------------------------- earn --

function earnMessage(s: EarnSnapshot): string | null {
  if (s.state === 'signedOut') return EMPTY_TEXT.signedOut;
  if (s.state === 'noLocation') return EMPTY_TEXT.noLocation;
  if (s.state === 'empty') return EMPTY_TEXT.noTasks;
  return null;
}

function EarnTotal({ s, p }: { s: Extract<EarnSnapshot, { state: 'ok' }>; p: WidgetPalette }) {
  const line = earnSubLine(s);
  return (
    <FlexWidget style={{ flexDirection: 'column' }}>
      <Big text={rupeesText(s.totalMinor)} p={p} />
      <FlexWidget style={{ flexDirection: 'row', marginTop: 2 }}>
        <Sub text={line.lead} color={p.muted} />
        {line.urgent ? <Sub text={line.urgent} color={p.urgent} font={SEMI} /> : null}
      </FlexWidget>
    </FlexWidget>
  );
}

function EarnTaskRow({ row, p, scheme, first }: { row: EarnRow; p: WidgetPalette; scheme: string; first: boolean }) {
  const sub = earnRowSub(row);
  return (
    <FlexWidget
      {...openUri(widgetUri(scheme, { side: 'worker', taskId: row.id }))}
      accessibilityLabel={`${row.title}, ${sub}, ${rupeesText(row.priceMinor)}`}
      style={{
        flex: 1,
        width: 'match_parent',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        ...(first ? {} : { borderTopWidth: 1, borderTopColor: p.line }),
      }}
    >
      <FlexWidget style={{ flex: 1, flexDirection: 'column', marginRight: 10 }}>
        <TextWidget text={row.title} maxLines={1} truncate="END" style={{ fontSize: 13, fontFamily: SEMI, color: p.ink }} />
        {sub ? (
          <TextWidget
            text={sub}
            maxLines={1}
            style={{ fontSize: 11, fontFamily: row.urgent ? SEMI : MEDIUM, color: row.urgent ? p.urgent : p.muted, marginTop: 2 }}
          />
        ) : null}
      </FlexWidget>
      <TextWidget text={rupeesText(row.priceMinor)} maxLines={1} style={{ fontSize: 14, fontFamily: SEMI, color: p.ink }} />
    </FlexWidget>
  );
}

function EarnWidget({ s, p, scheme, medium }: { s: EarnSnapshot; p: WidgetPalette; scheme: string; medium: boolean }) {
  const message = earnMessage(s);
  const tap = s.state === 'signedOut' ? OPEN_APP : openUri(widgetUri(scheme, { side: 'worker', taskId: null }));
  if (message || s.state !== 'ok') {
    return (
      <Card p={p} tap={tap} label={`TaskDrop, near you. ${message ?? ''}`}>
        <Label text="Near you" color={p.earn} />
        <Message text={message ?? ''} p={p} />
      </Card>
    );
  }
  const label = `TaskDrop, near you: ${rupeesText(s.totalMinor)} in ${s.count} open tasks`;
  if (!medium) {
    return (
      <Card p={p} tap={tap} label={label}>
        <Label text="Near you" color={p.earn} />
        <EarnTotal s={s} p={p} />
      </Card>
    );
  }
  return (
    <Card p={p} tap={tap} label={label} row>
      <FlexWidget style={{ width: 132, height: 'match_parent', flexDirection: 'column', justifyContent: 'space-between' }}>
        <Label text="Near you" color={p.earn} />
        <EarnTotal s={s} p={p} />
      </FlexWidget>
      <FlexWidget style={{ flex: 1, height: 'match_parent', flexDirection: 'column', marginLeft: 20 }}>
        {s.rows.map((row, i) => (
          <EarnTaskRow key={row.id} row={row} p={p} scheme={scheme} first={i === 0} />
        ))}
      </FlexWidget>
    </Card>
  );
}

// --------------------------------------------------------------------- hire --

function OfferLine({ o, p, first }: { o: OfferRow; p: WidgetPalette; first: boolean }) {
  return (
    <FlexWidget
      style={{
        flex: 1,
        width: 'match_parent',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        ...(first ? {} : { borderTopWidth: 1, borderTopColor: p.line }),
      }}
    >
      <FlexWidget style={{ flex: 1, flexDirection: 'column', marginRight: 10 }}>
        <TextWidget text={o.name} maxLines={1} truncate="END" style={{ fontSize: 13, fontFamily: SEMI, color: p.ink }} />
        {o.best ? <TextWidget text="Best offer" maxLines={1} style={{ fontSize: 11, fontFamily: SEMI, color: p.hire, marginTop: 2 }} /> : null}
      </FlexWidget>
      <TextWidget text={rupeesText(o.priceMinor)} maxLines={1} style={{ fontSize: 14, fontFamily: SEMI, color: o.best ? p.hire : p.ink }} />
    </FlexWidget>
  );
}

function HireHead({ s, p, lines }: { s: HireSnapshot; p: WidgetPalette; lines: number }) {
  const title = s.state === 'signedOut' ? null : s.taskTitle;
  return (
    <FlexWidget style={{ flexDirection: 'column' }}>
      <Label text="Offers" color={p.hire} />
      {title ? <TextWidget text={title} maxLines={lines} truncate="END" style={{ fontSize: 13, fontFamily: MEDIUM, color: p.muted, marginTop: 4 }} /> : null}
    </FlexWidget>
  );
}

function HireWidget({ s, p, scheme, medium }: { s: HireSnapshot; p: WidgetPalette; scheme: string; medium: boolean }) {
  const tap = s.state === 'signedOut' ? OPEN_APP : openUri(widgetUri(scheme, { side: 'poster', taskId: s.taskId }));
  if (s.state !== 'ok') {
    const message = s.state === 'signedOut' ? EMPTY_TEXT.signedOut : EMPTY_TEXT.noOffers;
    return (
      <Card p={p} tap={tap} label={`TaskDrop, offers. ${message}`}>
        <HireHead s={s} p={p} lines={medium ? 1 : 2} />
        <Message text={message} p={p} />
      </Card>
    );
  }
  const label = `TaskDrop, ${s.count} ${offersWord(s.count)} for ${s.taskTitle}, best ${rupeesText(s.bestMinor)}`;
  if (!medium) {
    return (
      <Card p={p} tap={tap} label={label}>
        <HireHead s={s} p={p} lines={1} />
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Big text={String(s.count)} p={p} />
          <FlexWidget style={{ flexDirection: 'row', marginTop: 2 }}>
            <Sub text="Best " color={p.muted} />
            <Sub text={rupeesText(s.bestMinor)} color={p.hire} font={SEMI} />
          </FlexWidget>
        </FlexWidget>
      </Card>
    );
  }
  return (
    <Card p={p} tap={tap} label={label} row>
      <FlexWidget style={{ width: 132, height: 'match_parent', flexDirection: 'column', justifyContent: 'space-between' }}>
        <HireHead s={s} p={p} lines={2} />
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Big text={String(s.count)} p={p} />
          <Sub text={offersWord(s.count)} color={p.muted} />
        </FlexWidget>
      </FlexWidget>
      <FlexWidget style={{ flex: 1, height: 'match_parent', flexDirection: 'column', marginLeft: 20 }}>
        {s.offers.map((o, i) => (
          <OfferLine key={`${i}-${o.name}`} o={o} p={p} first={i === 0} />
        ))}
      </FlexWidget>
    </Card>
  );
}

// -------------------------------------------------------------------- entry --

function one(name: WidgetName, snap: WidgetSnapshot, p: WidgetPalette, scheme: string) {
  switch (name) {
    case 'EarnSmall':
      return <EarnWidget s={snap.earn} p={p} scheme={scheme} medium={false} />;
    case 'EarnMedium':
      return <EarnWidget s={snap.earn} p={p} scheme={scheme} medium />;
    case 'HireSmall':
      return <HireWidget s={snap.hire} p={p} scheme={scheme} medium={false} />;
    case 'HireMedium':
      return <HireWidget s={snap.hire} p={p} scheme={scheme} medium />;
  }
}

/** Both looks of one widget; the launcher shows the one that matches the phone's light/dark setting. */
export function widgetFor(name: WidgetName, snap: WidgetSnapshot, scheme: string): WidgetRepresentation {
  return { light: one(name, snap, WIDGET_LIGHT, scheme), dark: one(name, snap, WIDGET_DARK, scheme) };
}
