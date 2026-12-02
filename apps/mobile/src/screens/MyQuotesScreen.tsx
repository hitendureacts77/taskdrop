import React, { useEffect, useState } from 'react';
import { BackButton } from '../components/kit';
import { useLayout } from '../lib/layout';
import { RowCard } from '../components/RowCard';
import { View, ScrollView, Pressable } from 'react-native';
import { Screen, Text, Row, Button, Avatar, formatINR } from '../components/ui';
import { AvatarPresence } from '../components/PresenceDot';
import { roughPlace } from '../lib/place';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { attachPosters, type TaskWithPoster } from '../data/api';
import { workForYou, type WorkMatch } from '../data/extras';
import { Icon } from '../components/Icon';

type WorkRow = TaskWithPoster & { match: WorkMatch | null };


/** Worker flow, Profile > Work for you: open requests that fit the worker, not yet offered on. The server ranks them
 * by the skills the worker picked and the ones learned from finished jobs (row K, migration 293); a matched card says
 * why ("You did 3 Repairs jobs"). _design_source.jsx lines 749-767, markup at TaskDrop App.dc.html lines 847-882. */
export function MyQuotesScreen() {
  const t = useTheme();
  const { back, go } = useNav();
  const { flash } = useActions();
  const { userId } = useAuth();
  const { desktop } = useLayout();
  const [picked, setPicked] = useState(0);
  const [rows, setRows] = useState<WorkRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        // Ranked on the server: their own posts and anything already offered on are left out; matches come first,
        // and the rest follow so the list is never empty just because nothing fits yet.
        const ranked = await workForYou(40);
        const withPosters = new Map((await attachPosters(ranked)).map((x) => [x.id, x]));
        if (!alive) return;
        setRows(ranked.flatMap((r) => {
          const p = withPosters.get(r.id);
          return p ? [{ ...p, match: r.match ?? null }] : [];
        }));
      } catch (e) {
        if (alive) flash(e instanceof Error ? e.message : 'Could not load work for you');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const current = rows[picked] ?? rows[0] ?? null;

  const openIt = () => {
    if (!current) return;
    go('taskDetail', {
      row: {
        id: current.id,
        sponsored: false,
        who: current.poster?.display_name ?? 'Customer',
        rating:
          current.poster && current.poster.poster_rating_count > 0
            ? Number(current.poster.poster_rating_avg).toFixed(1)
            : 'new',
        whoMeta: roughPlace(current.loc_label) ?? '',
        tag: 'SERVICES',
        title: current.title,
        meta: roughPlace(current.loc_label) ?? '',
        amountMinor: current.benchmark_minor,
        hasMedia: false,
        glyph: '',
        dur: null,
        body: current.description,
        by: null,
      },
    });
  };

  const wrapRows = (cards: React.ReactNode[]) =>
    desktop && cards.length > 0 ? (
      <View style={{ marginTop: 12 }}>
        <RowCard>{cards}</RowCard>
      </View>
    ) : (
      cards
    );

  return (
    <Screen>
      <View style={{ flex: 1 }}>
        <BackButton onBack={back} />

        <Text variant="h1" style={{ marginTop: 16 }}>
          Work for you
        </Text>
        <Text color="muted" variant="body" style={{ marginTop: 8, lineHeight: 21, marginBottom: 4 }}>
          Open requests that match your skills or the jobs you've finished, and you haven't sent an offer for yet.
        </Text>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
          {!loading && rows.length === 0 && (
            <Text color="muted" variant="body" style={{ marginTop: 24, lineHeight: 21 }}>
              Nothing open matches your skills right now. Add more skills in your
              profile, or browse all jobs.
            </Text>
          )}

          {/* Desktop: the offers are rows on one centred card (the picked one tinted); elsewhere a card each. */}
          {wrapRows(rows.map((row, i) => {
            const selected = i === picked;
            const poster = row.poster;
            const rated = poster && poster.poster_rating_count > 0;
            return (
              <Pressable
                key={row.id}
                onPress={() => setPicked(i)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`${row.title}, ${formatINR(row.benchmark_minor)}${row.match ? `. ${row.match.why}` : ''}`}
                style={
                  desktop
                    ? { backgroundColor: selected ? t.colors.accentSoft : t.colors.surface, padding: 16 }
                    : {
                        backgroundColor: selected ? t.colors.accentSoft : t.colors.surface,
                        borderWidth: 1,
                        borderColor: selected ? t.colors.accent : t.colors.line,
                        borderRadius: t.radius.lg,
                        padding: 14,
                        marginTop: 12,
                      }
                }
              >
                <Row gap={11} align="center">
                  <View>
                    <Avatar name={poster?.display_name ?? 'Customer'} size={36} />
                    <AvatarPresence lastSeen={poster?.last_seen_at} ring={t.colors.surface} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Row gap={7} align="center">
                      <Text variant="h3">{poster?.display_name ?? 'Customer'}</Text>
                      <Text color="muted" variant="caption">
                        {rated ? '★ ' + Number(poster.poster_rating_avg).toFixed(1) : 'new here'}
                      </Text>
                    </Row>
                    <Text color="muted" variant="caption" style={{ marginTop: 3 }}>
                      {roughPlace(row.loc_label) ?? 'Area not shared'}
                    </Text>
                  </View>
                  <Text variant="h3">{formatINR(row.benchmark_minor)}</Text>
                </Row>
                <Text variant="body" style={{ color: t.colors.text, marginTop: 11, lineHeight: 20 }}>
                  {row.title}
                </Text>
                {row.match && (
                  <Row gap={6} align="center" style={{ marginTop: 8 }}>
                    <Icon name={row.match.kind === 'learned' ? 'check' : 'briefcase'} size={13} color={t.colors.accentDeep} strokeWidth={2.2} />
                    <Text variant="caption" style={{ color: t.colors.accentDeep, fontWeight: '700' }}>
                      {row.match.why}
                    </Text>
                  </Row>
                )}
                {selected && (
                  <Row
                    gap={7}
                    align="center"
                    style={{
                      marginTop: 11,
                      paddingTop: 11,
                      borderTopWidth: 1,
                      borderTopColor: t.colors.accentBorder,
                    }}
                  >
                    <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: t.colors.accent }} />
                    <Text variant="label" style={{ color: t.colors.accentDeep, letterSpacing: 1 }}>
                      SELECTED
                    </Text>
                  </Row>
                )}
              </Pressable>
            );
          }))}
        </ScrollView>
      </View>

      {desktop ? (
        // Desktop: the caption on the left, the button at its natural width on the right, under a hairline.
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
            paddingVertical: 16,
            borderTopWidth: 1,
            borderTopColor: t.colors.line,
          }}
        >
          <Text color="muted" variant="caption" style={{ flex: 1, lineHeight: 18 }}>
            The customer picks an offer; the customer pays before you start.
          </Text>
          <Button
            label={current ? `Quote on this · ${formatINR(current.benchmark_minor)}` : 'Nothing to make an offer on'}
            onPress={openIt}
            style={{ minWidth: 260, paddingHorizontal: 24 }}
          />
        </View>
      ) : (
        <View style={{ paddingTop: 14, paddingBottom: 24 }}>
          <Button
            label={current ? `Quote on this · ${formatINR(current.benchmark_minor)}` : 'Nothing to make an offer on'}
            onPress={openIt}
          />
          <Text color="muted" variant="caption" style={{ textAlign: 'center', marginTop: 10, lineHeight: 18 }}>
            The customer picks an offer; the customer pays before you start.
          </Text>
        </View>
      )}
    </Screen>
  );
}
