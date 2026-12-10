import { View, Text as RNText, ScrollView } from 'react-native';
import { Screen } from '../components/ui';
import { TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { CONTACT, PRIVACY, REFUNDS, SHIPPING, TERMS, type LegalDoc } from '../legal/documents';

/**
 * Terms, Privacy, Cancellation and Refunds, Shipping and Contact Us -- public,
 * signed in or not, and linked as /terms, /privacy, /refunds, /shipping and /contact-us. The text is in src/legal/documents.ts.
 */
export function TermsScreen() {
  return <LegalPage doc={TERMS} />;
}

export function PrivacyScreen() {
  return <LegalPage doc={PRIVACY} />;
}

export function RefundsScreen() {
  return <LegalPage doc={REFUNDS} />;
}

export function ShippingScreen() {
  return <LegalPage doc={SHIPPING} />;
}

export function ContactUsScreen() {
  return <LegalPage doc={CONTACT} />;
}

// The top bar carries the page's one main heading (h1); the document's own title and its sections sit under it.
const H2 = { 'aria-level': 2 } as object;
const H3 = { 'aria-level': 3 } as object;

function LegalPage({ doc }: { doc: LegalDoc }) {
  const t = useTheme();
  const { back } = useNav();

  return (
    <Screen padded={false}>
      <TopBar title={doc.title} onBack={back} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
        <RNText accessibilityRole="header" {...H2} style={tx('800', 24, t.colors.ink, { letterSpacing: -0.6 })}>{doc.title}</RNText>
        <RNText style={tx('500', 12, t.colors.muted, { marginTop: 6 })}>Last updated {doc.updated}</RNText>
        <RNText style={tx('400', 14, t.colors.ink, { marginTop: 14, lineHeight: 21 })}>{doc.intro}</RNText>

        {doc.sections.map((s, i) => (
          <View key={s.heading} style={{ marginTop: 24 }}>
            <RNText accessibilityRole="header" {...H3} style={tx('800', 17, t.colors.ink, { letterSpacing: -0.3 })}>
              {i + 1}. {s.heading}
            </RNText>
            {s.body.map((b, j) =>
              typeof b === 'string' ? (
                <RNText key={j} style={tx('400', 14, t.colors.ink, { marginTop: 10, lineHeight: 21 })}>
                  {b}
                </RNText>
              ) : (
                <View key={j} style={{ marginTop: 6 }}>
                  {b.list.map((item) => (
                    <View key={item} style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                      <RNText style={tx('700', 14, t.colors.accentDeep, { lineHeight: 21 })}>•</RNText>
                      <RNText style={tx('400', 14, t.colors.ink, { flex: 1, lineHeight: 21 })}>{item}</RNText>
                    </View>
                  ))}
                </View>
              ),
            )}
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
