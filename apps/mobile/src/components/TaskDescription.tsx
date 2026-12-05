import type { ReactNode } from 'react';
import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';

/**
 * A stored description is a summary line, then bullets (see
 * briefToDescription). Some bullets are facts ("Location: Somewhere nearby"),
 * the rest are what the worker should do. Printed as-is it reads like a
 * recipe; split apart it reads like a brief.
 */
export type ParsedDescription = {
  summary: string;
  facts: { label: string; value: string }[];
  steps: string[];
};

const BULLET = /^\s*(?:[•\-*·]|\d+[.)])\s+/;
const FACT = /^([A-Z][A-Za-z &/]{1,22}):\s*(.+)$/;

export function parseDescription(text: string | null | undefined): ParsedDescription {
  const summary: string[] = [];
  const facts: ParsedDescription['facts'] = [];
  const steps: string[] = [];
  for (const raw of (text ?? '').split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!BULLET.test(line)) {
      summary.push(line);
      continue;
    }
    const item = line.replace(BULLET, '').trim();
    const fact = FACT.exec(item);
    if (fact) facts.push({ label: fact[1].trim(), value: fact[2].trim() });
    else if (item) steps.push(item);
  }
  return { summary: summary.join(' '), facts, steps };
}

/**
 * One line for a card: the summary when it says something the title doesn't,
 * otherwise the facts and first steps, joined quietly.
 */
export function descriptionPreview(text: string | null | undefined, title?: string): string {
  const d = parseDescription(text);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const summaryAddsSomething = d.summary && norm(d.summary) !== norm(title ?? '');
  const parts = [
    ...(summaryAddsSomething ? [d.summary.replace(/\.$/, '')] : []),
    ...d.facts.map((f) => f.value),
    ...d.steps,
  ];
  return parts.join(' · ');
}

export type ExtraRow = { label: string; value?: string; node?: ReactNode };

export function TaskDescription({
  text,
  title,
  size = 'md',
  extraRows = [],
}: {
  text: string | null | undefined;
  /** Leave out a summary that only repeats the title. */
  title?: string;
  size?: 'sm' | 'md';
  /** More label/value rows, printed in the same list right under the description's own facts. */
  extraRows?: ExtraRow[];
}) {
  const t = useTheme();
  const d = parseDescription(text);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const showSummary = d.summary && norm(d.summary) !== norm(title ?? '');
  const body = size === 'sm' ? 13 : 14;

  if (!showSummary && d.facts.length === 0 && d.steps.length === 0 && extraRows.length === 0) {
    return <RNText style={tx('400', body, t.colors.muted)}>No description</RNText>;
  }

  // Owner, 4 Dec 2026: the grid of grey boxes read as clutter. Now three calm parts, each under a small
  // sentence-case heading: the summary as plain text, the facts as label/value rows on hairlines, and a
  // plain checklist. Shared by the customer's task page, the worker's task page and the offer screens.
  const heading = (label: string) => (
    <RNText accessibilityRole="header" style={tx('700', 12.5, t.colors.muted, { marginBottom: 6 })}>
      {label}
    </RNText>
  );
  return (
    <View style={{ gap: 18 }}>
      {showSummary ? (
        <RNText style={tx('400', body + 1, t.colors.ink, { lineHeight: Math.round((body + 1) * 1.5) })}>{d.summary}</RNText>
      ) : null}

      {d.facts.length > 0 || extraRows.length > 0 ? (
        <View>
          {heading('Details')}
          <View style={{ borderTopWidth: 1, borderTopColor: t.colors.line }}>
            {d.facts.map((f) => (
              <View
                key={f.label + f.value}
                accessible
                accessibilityLabel={`${f.label}: ${f.value}`}
                style={{ flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.colors.line }}
              >
                <RNText style={tx('500', body - 0.5, t.colors.muted, { width: '36%', lineHeight: Math.round(body * 1.45) })}>{f.label}</RNText>
                <RNText style={tx('700', body, t.colors.ink, { flex: 1, lineHeight: Math.round(body * 1.45) })}>{f.value}</RNText>
              </View>
            ))}
            {extraRows.map((r) => (
              <View
                key={'x' + r.label}
                accessible
                accessibilityLabel={r.value != null ? `${r.label}: ${r.value}` : r.label}
                style={{ flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.colors.line }}
              >
                <RNText style={tx('500', body - 0.5, t.colors.muted, { width: '36%', lineHeight: Math.round(body * 1.45) })}>{r.label}</RNText>
                {r.node ?? <RNText style={tx('700', body, t.colors.ink, { flex: 1, lineHeight: Math.round(body * 1.45) })}>{r.value}</RNText>}
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {d.steps.length > 0 ? (
        <View>
          {heading('What’s expected')}
          <View style={{ gap: 10, marginTop: 2 }}>
            {d.steps.map((s, i) => (
              <View key={s + i} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                <View style={{ height: Math.round(body * 1.45), justifyContent: 'center' }}>
                  <Icon name="check" size={14} color={t.colors.accentDeep} strokeWidth={2.4} />
                </View>
                <RNText style={tx('500', body, t.colors.text, { flex: 1, lineHeight: Math.round(body * 1.45) })}>{s}</RNText>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
