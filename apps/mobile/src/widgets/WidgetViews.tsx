'use no memo';
/**
 * The four Android home-screen widgets as react-native-android-widget trees (docs/design/home-widgets). Only
 * imported from the Android-only files (nativeWidgets.android.ts, taskHandler.tsx), so the web bundle and iOS never
 * load the library.
 *
 * The library draws each tree to a still image with tap areas over it; the launcher shows that image. Nothing moves
 * on the home screen: a widget is redrawn when its data changes (the mock-ups' number roll only illustrates that).
 *
 * Nothing may be cut off: the big figure and the lines under it pick their font size from the text length
 * (snapshot.ts fitSize), titles end in an ellipsis, and a medium widget shows only the rows that fully fit.
 */
import { FlexWidget, SvgWidget, TextWidget, type WidgetRepresentation } from 'react-native-android-widget';
import { WIDGET_DARK, WIDGET_LIGHT, type WidgetName, type WidgetPalette } from './palette';
import {
  BIG_MAX,
  BIG_MIN,
  BIG_SPACING_EM,
  EMPTY_TEXT,
  MEDIUM_LEFT_WIDTH,
  SMALL_TEXT_WIDTH,
  WIDGET_TEXT,
  earnMediumSub,
  earnRowSub,
  earnSmallSub,
  fitSize,
  fits,
  lowestText,
  offerSub,
  offersCount,
  offersText,
  rupeesText,
  textWidth,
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

/** The label: 13 down to 11 to fit the line beside the drop; if it still does not, it wraps to a second line. */
function Label({ text, color, width }: { text: string; color: `#${string}`; width: number }) {
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
      <SvgWidget svg={drop(color)} style={{ width: 14, height: 14, marginRight: 6 }} />
      <TextWidget text={text} maxLines={2} truncate="END" style={{ fontSize: fitSize(text, width - 20, 13, 11), fontFamily: SEMI, color }} />
    </FlexWidget>
  );
}

/** The big figure: its size comes from the text length so it always fits `width` (never cut off). */
function Big({ text, p, width, max = BIG_MAX }: { text: string; p: WidgetPalette; width: number; max?: number }) {
  const size = fitSize(text, width, max, BIG_MIN, BIG_SPACING_EM);
  return <TextWidget text={text} maxLines={1} style={{ fontSize: size, fontFamily: BOLD, color: p.ink, letterSpacing: size * BIG_SPACING_EM }} />;
}

/** A line under the figure: 13 down to 11 to fit one line, else it wraps (up to `lines`). */
const Sub = ({ text, color, width, font = MEDIUM, lines = 1 }: { text: string; color: `#${string}`; width: number; font?: string; lines?: number }) => (
  <TextWidget text={text} maxLines={lines} truncate="END" style={{ fontSize: fitSize(text, width, 13, 11), fontFamily: font, color }} />
);

const RowsHeader = ({ text, p }: { text: string; p: WidgetPalette }) => (
  <TextWidget text={text} maxLines={1} style={{ fontSize: 11, fontFamily: SEMI, color: p.muted, marginBottom: 4 }} />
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

function EarnTop({ s, p, medium }: { s: Extract<EarnSnapshot, { state: 'ok' }>; p: WidgetPalette; medium: boolean }) {
  const width = medium ? MEDIUM_LEFT_WIDTH : SMALL_TEXT_WIDTH;
  return (
    <FlexWidget style={{ flexDirection: 'column' }}>
      <Big text={rupeesText(s.top.priceMinor)} p={p} width={width} />
      <TextWidget text={s.top.title} maxLines={1} truncate="END" style={{ fontSize: 12, fontFamily: SEMI, color: p.ink, marginTop: 1 }} />
      <Sub text={medium ? earnMediumSub(s) : earnSmallSub(s)} color={p.muted} width={width} lines={2} />
    </FlexWidget>
  );
}

/**
 * How wide the rows column of a medium widget is, in dp: the widget less its padding (18 each side), the left
 * column and the gap. The launcher tells the widget its width; 300 is a usual 4-cell width when it does not.
 */
const rowsWidth = (widgetWidth?: number) => Math.max(96, Math.round(widgetWidth && widgetWidth > 0 ? widgetWidth : 300) - 36 - MEDIUM_LEFT_WIDTH - 20);

/**
 * The width left for a row's title once its price is drawn in full. The title is cut with an ellipsis; a price is
 * never cut (on a phone a long title used to push the price out of the row).
 */
const rowTitleWidth = (rowWidth: number, price: string) => Math.max(40, rowWidth - Math.ceil(textWidth(price, 14) * 1.1) - 12);

function EarnTaskRow({ row, p, scheme, first, width }: { row: EarnRow; p: WidgetPalette; scheme: string; first: boolean; width: number }) {
  const sub = earnRowSub(row);
  const price = rupeesText(row.priceMinor);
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
      <FlexWidget style={{ width: rowTitleWidth(width, price), flexDirection: 'column' }}>
        <TextWidget text={row.title} maxLines={1} truncate="END" style={{ fontSize: 13, fontFamily: SEMI, color: p.ink }} />
        {sub ? (
          <TextWidget
            text={sub}
            maxLines={1}
            style={{ fontSize: 11, fontFamily: row.urgent ? SEMI : MEDIUM, color: row.urgent ? p.urgent : p.muted, marginTop: 2 }}
          />
        ) : null}
      </FlexWidget>
      <TextWidget text={price} maxLines={1} style={{ fontSize: 14, fontFamily: SEMI, color: p.ink }} />
    </FlexWidget>
  );
}

function EarnWidget({ s, p, scheme, medium, widgetWidth }: { s: EarnSnapshot; p: WidgetPalette; scheme: string; medium: boolean; widgetWidth?: number }) {
  const message = earnMessage(s);
  if (message || s.state !== 'ok') {
    const tap = s.state === 'signedOut' ? OPEN_APP : openUri(widgetUri(scheme, { side: 'worker', taskId: null }));
    return (
      <Card p={p} tap={tap} label={`TaskDrop, ${WIDGET_TEXT.earnLabel}. ${message ?? ''}`}>
        <Label text={WIDGET_TEXT.earnLabel} color={p.earn} width={SMALL_TEXT_WIDTH} />
        <Message text={message ?? ''} p={p} />
      </Card>
    );
  }
  const tap = openUri(widgetUri(scheme, { side: 'worker', taskId: s.top.id }));
  const label = `TaskDrop, top pay near you: ${rupeesText(s.top.priceMinor)}, ${s.top.title}. ${medium ? earnMediumSub(s) : earnSmallSub(s)}`;
  if (!medium) {
    return (
      <Card p={p} tap={tap} label={label}>
        <Label text={WIDGET_TEXT.earnLabel} color={p.earn} width={SMALL_TEXT_WIDTH} />
        <EarnTop s={s} p={p} medium={false} />
      </Card>
    );
  }
  return (
    <Card p={p} tap={tap} label={label} row>
      <FlexWidget style={{ width: MEDIUM_LEFT_WIDTH, height: 'match_parent', flexDirection: 'column', justifyContent: 'space-between' }}>
        <Label text={WIDGET_TEXT.earnLabel} color={p.earn} width={MEDIUM_LEFT_WIDTH} />
        <EarnTop s={s} p={p} medium />
      </FlexWidget>
      <FlexWidget style={{ flex: 1, height: 'match_parent', flexDirection: 'column', marginLeft: 20 }}>
        <RowsHeader text={WIDGET_TEXT.earnRows} p={p} />
        {s.rows.map((row, i) => (
          <EarnTaskRow key={row.id} row={row} p={p} scheme={scheme} first={i === 0} width={rowsWidth(widgetWidth)} />
        ))}
      </FlexWidget>
    </Card>
  );
}

// --------------------------------------------------------------------- hire --

function OfferLine({ o, p, first, width }: { o: OfferRow; p: WidgetPalette; first: boolean; width: number }) {
  const price = rupeesText(o.priceMinor);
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
      <FlexWidget style={{ width: rowTitleWidth(width, price), flexDirection: 'column' }}>
        <TextWidget text={o.name} maxLines={1} truncate="END" style={{ fontSize: 13, fontFamily: SEMI, color: p.ink }} />
        <TextWidget
          text={offerSub(o)}
          maxLines={1}
          style={{ fontSize: 11, fontFamily: o.best ? SEMI : MEDIUM, color: o.best ? p.hire : p.muted, marginTop: 2 }}
        />
      </FlexWidget>
      <TextWidget text={price} maxLines={1} style={{ fontSize: 14, fontFamily: SEMI, color: o.best ? p.hire : p.ink }} />
    </FlexWidget>
  );
}

function HireTitle({ title, lines, p }: { title: string | null; lines: number; p: WidgetPalette }) {
  if (!title) return null;
  return <TextWidget text={title} maxLines={lines} truncate="END" style={{ fontSize: 12, fontFamily: MEDIUM, color: p.muted, marginTop: 2 }} />;
}

/** "3 offers": the number large, the word smaller beside it on the same baseline; the number is sized to what is left. */
function OffersCount({ n, p, width, max }: { n: number; p: WidgetPalette; width: number; max: number }) {
  const { num, word } = offersCount(n);
  const wordSize = 14;
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
      <Big text={num} p={p} width={width - textWidth(word, wordSize) - 8} max={max} />
      <TextWidget text={word} maxLines={1} style={{ fontSize: wordSize, fontFamily: SEMI, color: p.ink, marginLeft: 5, marginBottom: 3 }} />
    </FlexWidget>
  );
}

/** "Lowest offer ₹300" in the Hire accent; a long amount shrinks it, then falls back to "Lowest ₹3,500". */
function LowestLine({ minor, p, width }: { minor: number; p: WidgetPalette; width: number }) {
  const full = lowestText(minor);
  const text = fits(full, 11, width) ? full : `Lowest ${rupeesText(minor)}`;
  return <Sub text={text} color={p.hire} width={width} font={SEMI} />;
}

function HireWidget({ s, p, scheme, medium, widgetWidth }: { s: HireSnapshot; p: WidgetPalette; scheme: string; medium: boolean; widgetWidth?: number }) {
  const tap = s.state === 'signedOut' ? OPEN_APP : openUri(widgetUri(scheme, { side: 'poster', taskId: s.taskId }));
  const width = medium ? MEDIUM_LEFT_WIDTH : SMALL_TEXT_WIDTH;
  if (s.state !== 'ok') {
    const none = s.state === 'noOffers';
    const title = s.state === 'noOffers' ? s.taskTitle : null;
    return (
      <Card
        p={p}
        tap={tap}
        label={`TaskDrop, ${WIDGET_TEXT.hireLabel}. ${none ? `${EMPTY_TEXT.noOffers}. ${WIDGET_TEXT.noOffersSub}` : EMPTY_TEXT.signedOut}`}
      >
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Label text={WIDGET_TEXT.hireLabel} color={p.hire} width={SMALL_TEXT_WIDTH} />
          <HireTitle title={title} lines={1} p={p} />
        </FlexWidget>
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Message text={none ? EMPTY_TEXT.noOffers : EMPTY_TEXT.signedOut} p={p} />
          {none ? <Sub text={WIDGET_TEXT.noOffersSub} color={p.muted} width={SMALL_TEXT_WIDTH} lines={2} /> : null}
        </FlexWidget>
      </Card>
    );
  }
  const label = `TaskDrop, ${offersText(s.count)} on ${s.taskTitle}, ${lowestText(s.lowestMinor)}`;
  if (!medium) {
    return (
      <Card p={p} tap={tap} label={label}>
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Label text={WIDGET_TEXT.hireLabel} color={p.hire} width={width} />
          <HireTitle title={s.taskTitle} lines={1} p={p} />
        </FlexWidget>
        <FlexWidget style={{ flexDirection: 'column' }}>
          <OffersCount n={s.count} p={p} width={width} max={26} />
          <LowestLine minor={s.lowestMinor} p={p} width={width} />
        </FlexWidget>
      </Card>
    );
  }
  return (
    <Card p={p} tap={tap} label={label} row>
      <FlexWidget style={{ width: MEDIUM_LEFT_WIDTH, height: 'match_parent', flexDirection: 'column', justifyContent: 'space-between' }}>
        <FlexWidget style={{ flexDirection: 'column' }}>
          <Label text={WIDGET_TEXT.hireLabel} color={p.hire} width={width} />
          <HireTitle title={s.taskTitle} lines={2} p={p} />
        </FlexWidget>
        <FlexWidget style={{ flexDirection: 'column' }}>
          <OffersCount n={s.count} p={p} width={width} max={24} />
          <LowestLine minor={s.lowestMinor} p={p} width={width} />
        </FlexWidget>
      </FlexWidget>
      <FlexWidget style={{ flex: 1, height: 'match_parent', flexDirection: 'column', marginLeft: 20 }}>
        <RowsHeader text={WIDGET_TEXT.hireRows} p={p} />
        {s.offers.map((o, i) => (
          <OfferLine key={`${i}-${o.name}`} o={o} p={p} first={i === 0} width={rowsWidth(widgetWidth)} />
        ))}
      </FlexWidget>
    </Card>
  );
}

// -------------------------------------------------------------------- entry --

function one(name: WidgetName, snap: WidgetSnapshot, p: WidgetPalette, scheme: string, widgetWidth?: number) {
  switch (name) {
    case 'EarnSmall':
      return <EarnWidget s={snap.earn} p={p} scheme={scheme} medium={false} />;
    case 'EarnMedium':
      return <EarnWidget s={snap.earn} p={p} scheme={scheme} medium widgetWidth={widgetWidth} />;
    case 'HireSmall':
      return <HireWidget s={snap.hire} p={p} scheme={scheme} medium={false} />;
    case 'HireMedium':
      return <HireWidget s={snap.hire} p={p} scheme={scheme} medium widgetWidth={widgetWidth} />;
  }
}

/** Both looks of one widget; the launcher shows the one that matches the phone's light/dark setting. */
/** `widgetWidth` is the widget's width in dp as the launcher reports it; the medium widgets size their rows from it. */
export function widgetFor(name: WidgetName, snap: WidgetSnapshot, scheme: string, widgetWidth?: number): WidgetRepresentation {
  return { light: one(name, snap, WIDGET_LIGHT, scheme, widgetWidth), dark: one(name, snap, WIDGET_DARK, scheme, widgetWidth) };
}
