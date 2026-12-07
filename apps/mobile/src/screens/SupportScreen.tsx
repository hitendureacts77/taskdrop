import { useState } from 'react';
import { View, Text as RNText, Pressable, ScrollView, Linking } from 'react-native';
import { Screen } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { PrimaryButton, TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, type ScreenName } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { ArticleBody, ArticleFeedback, HelpCentre } from '../components/HelpCentre';
import { REPLY_PROMISE } from '../lib/supportTicket';
import { linkTo } from '../lib/webLink';
import { pathForEntry } from '../navigation/webAddress';
import { HELP_TOPICS } from '../lib/helpArticles';
import { company } from '../legal/company';
import { SECURITY_REPORT_INTRO, SECURITY_REPORT_PROMISES, SECURITY_REPORT_RULES, SECURITY_REPORT_TITLE, securityReportContact } from '../legal/securityReports';

/**
 * Support -- public, signed in or not, and linked as ?page=support. The app
 * stores ask for one address that explains how to get help, and a person who
 * cannot sign in has no Help & support to open, so this page works without an
 * account: contact details, answers to the questions people actually ask, and
 * the legal pages. Signed in, it hands over to Help & support (HelpScreen),
 * where a conversation with the team is kept.
 *
 * The articles are lib/helpArticles.ts; each one describes what the app does
 * today. Fees are admin-configurable, so they are not repeated; "How fees work"
 * reads the live values. Articles open in place so no account is needed.
 */

const topicCategory = (topic: string) => HELP_TOPICS.find((x) => x.key === topic)?.category ?? 'other';

export function SupportScreen() {
  const t = useTheme();
  const { back, go } = useNav();
  const { userId } = useAuth();
  const [open, setOpen] = useState<string | null>(null);

  const mail = (to: string) => {
    void Linking.openURL(`mailto:${to}?subject=${encodeURIComponent('TaskDrop support')}`).catch(() => {});
  };

  const card = {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.colors.line,
    backgroundColor: t.colors.surface,
  } as const;

  return (
    <Screen padded={false}>
      <TopBar title="Support" onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <RNText style={tx('800', 24, t.colors.ink, { letterSpacing: -0.6 })}>How can we help?</RNText>
        <RNText style={tx('400', 14, t.colors.muted, { marginTop: 6, lineHeight: 21 })}>
          {`Find a quick answer below, or write to the team. ${REPLY_PROMISE}`}
        </RNText>

        <View style={[card, { marginTop: 18, padding: 16, backgroundColor: t.colors.accentSoft, borderColor: t.colors.accentBorder }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="chat" size={20} color={t.colors.accentDeep} />
            <RNText style={tx('800', 16, t.colors.ink)}>Talk to the team</RNText>
          </View>
          {userId ? (
            <>
              <RNText style={tx('400', 13, t.colors.ink, { marginTop: 8, lineHeight: 19 })}>
                Send a message from Help & support, with photos if they help. Replies come back to you there, and as a notification.
              </RNText>
              <PrimaryButton label="Open Help & support" onPress={() => go('help')} style={{ marginTop: 14 }} />
            </>
          ) : (
            <>
              <RNText style={tx('400', 13, t.colors.ink, { marginTop: 8, lineHeight: 19 })}>
                {company.email
                  ? 'Cannot sign in, or do not have an account yet? Email us. If you can sign in, use Help & support so the whole conversation stays in the app.'
                  : 'Sign in to message the team from Help & support. Replies come back to you there, and as a notification.'}
              </RNText>
              {!company.email ? <PrimaryButton label="Sign in" onPress={() => go('welcome')} style={{ marginTop: 14 }} /> : null}
            </>
          )}
          {company.email ? (
            <Pressable
              onPress={() => mail(company.email!)}
              accessibilityRole="link"
              accessibilityLabel={`Email ${company.email}`}
              hitSlop={8}
              style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <Icon name="send" size={16} color={t.colors.accentDeep} />
              <RNText style={tx('700', 14, t.colors.accentDeep)}>{company.email}</RNText>
            </Pressable>
          ) : null}
        </View>

        <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 26 })}>HELP ARTICLES</RNText>
        <View style={{ marginTop: 10 }}>
          <HelpCentre
            openId={open}
            onOpen={(a) => setOpen(open === a.id ? null : a.id)}
            renderOpen={(a) => (
              <>
                <ArticleBody article={a} />
                <ArticleFeedback
                  onContact={() => (userId ? go('contact', { topic: topicCategory(a.topic) }) : company.email ? mail(company.email) : go('welcome'))}
                  contactLabel={userId ? 'Contact support' : company.email ? `Email ${company.email}` : 'Sign in to contact support'}
                />
              </>
            )}
          />
        </View>

        <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 26 })}>RULES AND POLICIES</RNText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18, marginTop: 12, paddingHorizontal: 2 }}>
          {(
            [
              ['terms', 'Terms of Service', 'shield'],
              ['privacy', 'Privacy Policy', 'lock'],
              ['refunds', 'Cancellation and Refunds', 'card'],
              ['shipping', 'Shipping and Delivery', 'send'],
              ['contact-us', 'Contact Us', 'help'],
              ['copyright', 'Copyright', 'flag'],
            ] as [ScreenName, string, IconName][]
          ).map(([page, label, icon]) => (
            <Pressable key={page} {...linkTo(pathForEntry(page, {}), () => go(page))} accessibilityRole="link" hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name={icon} size={14} color={t.colors.accentDeep} />
              <RNText style={tx('700', 13, t.colors.accentDeep)}>{label}</RNText>
            </Pressable>
          ))}
        </View>

        <View style={[card, { marginTop: 22, padding: 14 }]}>
          <RNText style={tx('800', 14, t.colors.ink)}>Complaints and the Grievance Officer</RNText>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6, lineHeight: 18 })}>
            For a complaint about TaskDrop or content on it, write to our Grievance Officer. We acknowledge complaints within 24 hours and aim to resolve them within 15 days.
          </RNText>
          <RNText style={tx('600', 13, t.colors.ink, { marginTop: 8 })}>{company.grievanceName ?? 'Grievance Officer'}</RNText>
          {company.grievanceEmail ? (
            <Pressable onPress={() => mail(company.grievanceEmail!)} accessibilityRole="link" hitSlop={8} style={{ marginTop: 4 }}>
              <RNText style={tx('700', 13, t.colors.accentDeep)}>{company.grievanceEmail}</RNText>
            </Pressable>
          ) : (
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>Through Help & support in the app.</RNText>
          )}
          {company.address ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>{company.address}</RNText> : null}
        </View>

        <View style={[card, { marginTop: 22, padding: 14 }]}>
          <RNText style={tx('800', 14, t.colors.ink)}>{SECURITY_REPORT_TITLE}</RNText>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6, lineHeight: 18 })}>{SECURITY_REPORT_INTRO}</RNText>
          <RNText style={tx('700', 12, t.colors.ink, { marginTop: 10 })}>Please</RNText>
          {SECURITY_REPORT_RULES.map((x) => (
            <RNText key={x} style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>• {x}</RNText>
          ))}
          <RNText style={tx('700', 12, t.colors.ink, { marginTop: 10 })}>In return</RNText>
          {SECURITY_REPORT_PROMISES.map((x) => (
            <RNText key={x} style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 18 })}>• {x}</RNText>
          ))}
          <RNText style={tx('400', 12, t.colors.ink, { marginTop: 10, lineHeight: 18 })}>{securityReportContact(company.email)}</RNText>
          {company.email ? (
            <Pressable onPress={() => mail(company.email!)} accessibilityRole="link" hitSlop={8} style={{ marginTop: 6 }}>
              <RNText style={tx('700', 13, t.colors.accentDeep)}>{company.email}</RNText>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}
