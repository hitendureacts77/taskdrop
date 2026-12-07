import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, ActivityIndicator } from 'react-native';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { ConfirmDialog, Field, Pill, PrimaryButton, TopBar } from '../components/kit';
import { takeDownServiceWords } from '../lib/consequences';
import { ListingCard } from '../components/ListingCard';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { isNeedsAccount, needAccount } from '../lib/guest';
import { useActions } from '../providers/AppStateProvider';
import { createListing, getTask, removeListing, updateListing, type Task } from '../data/api';
import { MediaAttach } from '../components/MediaAttach';
import { SkillPicker } from '../components/SkillPicker';
import type { TaskMedia } from '../lib/media';
import { pillarFor } from '../lib/taskBrief';
import { findContactIssue, contactIssueMessage } from '../lib/mask';
import { roughPlace } from '../lib/place';
import { LocationSheet } from '../components/LocationSheet';
import { ActionBar, FieldRow, FormPage, FormSection } from '../components/FormPage';
import { useLayout } from '../lib/layout';
import { wholeDigits, wholeText } from '../lib/rupeeInput';
import { listingPriceIssue } from '../lib/listingPrice';

const DELIVERY = [1, 2, 3, 5, 7];
const PREFIX = 'I will ';

/**
 * A worker's gig offer: "I will design your logo", from ₹800, 3-day delivery.
 * Posters browse these and hire straight from them. Opened empty to list a
 * new one, or with a taskId to edit (or take down) an existing listing.
 */
export function ListingEditScreen() {
  const t = useTheme();
  const { desktop } = useLayout();
  const { back, go, params } = useNav();
  const { userId, guest } = useAuth();
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const { flash, celebrate } = useActions();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const [loaded, setLoaded] = useState<Task | null | undefined>(taskId ? undefined : null);
  const [what, setWhat] = useState('');
  const [details, setDetails] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState(3);
  const [category, setCategory] = useState<string | null>(null);
  // A photo or video, added while listing (the server cannot change it on a later edit).
  const [media, setMedia] = useState<TaskMedia | null>(null);
  // Where the gig is offered: remote, or around an area. Only the area name and
  // a pin rounded to about a kilometre are kept -- never the exact spot.
  const [remote, setRemote] = useState(true);
  const [area, setArea] = useState<{ label: string; lat: number; lng: number } | null>(null);
  const [pickArea, setPickArea] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removeAsk, setRemoveAsk] = useState(false);

  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    // An edit route never turns into a create: a listing that is gone (or cannot be read) sends the person back.
    const leave = (msg: string) => {
      if (!alive) return;
      flash(msg);
      back();
    };
    void getTask(taskId).then((task) => {
      if (!alive) return;
      if (!task) return leave('This service is no longer available');
      setLoaded(task);
      setWhat(task.title.replace(/^i will\s+/i, ''));
      setDetails(task.description ?? '');
      // A price is optional (owner, 1 Dec 2026): a service saved without one opens with the box empty.
      setPrice(task.benchmark_minor > 0 ? String(Math.round(task.benchmark_minor / 100)) : '');
      setDays(Math.max(1, Math.round(task.time_limit_minutes / 1440)));
      setCategory(task.category);
      if (task.loc_label && task.loc_label !== 'Remote' && task.loc_lat != null && task.loc_lng != null) {
        setRemote(false);
        setArea({ label: task.loc_label, lat: task.loc_lat, lng: task.loc_lng });
      }
    }, () => leave('Could not open this service. Please try again'));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per listing; flash/back are stable enough here
  }, [taskId]);

  const title = PREFIX + what.trim();
  const priceNum = Number(wholeDigits(price));
  const issue = findContactIssue(what + ' ' + details);
  const missing =
    what.trim().length < 4
      ? 'Say what you’ll do after “I will”'
      : details.trim().length < 10
        ? 'Add what’s included — a line or two'
        : listingPriceIssue(priceNum)
          ? listingPriceIssue(priceNum)
          : issue
            ? contactIssueMessage(issue)
            : !remote && !area
              ? 'Pick the area you work in, or choose Remote'
              : null;

  const save = async () => {
    if (missing) return flash(missing);
    // Never create from an edit route: if the listing did not load, there is nothing to save.
    if (taskId && !loaded) return;
    if (guest) return needAccount('publish', () => saveRef.current());
    if (!userId) return;
    setBusy(true);
    try {
      const round = (n: number) => Math.round(n * 100) / 100;
      const input = {
        title,
        description: details.trim(),
        // No price (0): people ask for a quote, and the helper answers with an offer on their task.
        priceMinor: priceNum > 0 ? Math.round(priceNum * 100) : 0,
        deliveryDays: days,
        category,
        locLabel: remote || !area ? 'Remote' : area.label,
        locLat: remote || !area ? null : round(area.lat),
        locLng: remote || !area ? null : round(area.lng),
      };
      if (loaded) await updateListing(loaded.id, input);
      // The category also picks the group (services, products, local help) the listing is filed under.
      else await createListing(userId, { ...input, pillar: pillarFor(category ?? 'Other'), media });
      celebrate(loaded ? 'Service updated' : 'Your service is live');
      back();
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not save your service');
    } finally {
      setBusy(false);
    }
  };
  saveRef.current = () => save();

  const remove = async () => {
    if (!loaded) return;
    setBusy(true);
    try {
      await removeListing(loaded.id);
      flash('Service taken down');
      back();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not take it down');
    } finally {
      setBusy(false);
    }
  };

  if (loaded === undefined) {
    return (
      <Screen padded={false}>
        <TopBar title="Edit service" onBack={back} />
        <ActivityIndicator color={t.colors.accent} style={{ marginTop: 40 }} />
      </Screen>
    );
  }

  const preview: Task | null = loaded
    ? { ...loaded, title, description: details, benchmark_minor: Math.round((priceNum || 0) * 100), time_limit_minutes: days * 1440, category, loc_label: remote || !area ? 'Remote' : area.label }
    : null;

  // Phone: a small caps label above each block, as before. Desktop: the FormSection titles replace them.
  const label = (s: string, top = 20) => (
    <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: top })}>{s}</RNText>
  );
  // Desktop only: a field label above one of two side-by-side blocks.
  const fieldLabel = (s: string) => <RNText style={tx('600', 13, t.colors.ink, { marginBottom: 8 })}>{s}</RNText>;
  // The phone gaps (set under each phone label); on a desktop the sections space themselves.
  const gap = (phone: number, desk = 0) => (desktop ? desk : phone);

  const intro = 'Say what you’ll do and, if you like, what it costs. Customers looking for this can hire you straight from it.';
  const previewLabel = 'PREVIEW · HOW CUSTOMERS SEE IT';
  const previewCard = (
    <ListingCard
      task={preview ?? ({ id: 'preview', title, description: details, benchmark_minor: Math.round((priceNum || 0) * 100), time_limit_minutes: days * 1440, category, status: 'OPEN' } as Task)}
      onPress={() => {}}
      inert
    />
  );
  const linkStyle = desktop
    ? ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 } as const)
    : ({ alignSelf: 'center', marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 6 } as const);
  const promote =
    loaded && loaded.status === 'OPEN' ? (
      <Pressable onPress={() => go('promote', { taskId: loaded.id })} accessibilityRole="button" style={linkStyle}>
        <Icon name="trending" size={14} color={t.colors.accentDeep} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Promote this service</RNText>
      </Pressable>
    ) : null;
  const takeDown = loaded ? (
    <>
      <Pressable onPress={() => setRemoveAsk(true)} disabled={busy} accessibilityRole="button" style={linkStyle}>
        <Icon name="close" size={14} color={t.colors.signal} />
        <RNText style={tx('700', 13, t.colors.signalDeep)}>Take this service down</RNText>
      </Pressable>
      <ConfirmDialog
        visible={removeAsk}
        {...takeDownServiceWords()}
        onCancel={() => setRemoveAsk(false)}
        onConfirm={() => {
          setRemoveAsk(false);
          void remove();
        }}
      />
    </>
  ) : null;

  return (
    <Screen padded={false}>
      <TopBar title={loaded ? 'Edit service' : 'Offer a service'} onBack={back} />
      <FormPage
        scrollProps={{ hugContent: true, style: { flex: 1 }, contentContainerStyle: { paddingHorizontal: 20, paddingBottom: 28 }, keyboardShouldPersistTaps: 'handled' }}
        aside={
          <View style={{ backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.line, borderRadius: t.radius.lg, padding: 20 }}>
            <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2 })}>{previewLabel}</RNText>
            <View style={{ marginTop: 12 }}>
              {what.trim() ? (
                previewCard
              ) : (
                <View style={{ borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.colors.line, borderRadius: 14, padding: 16 }}>
                  <RNText style={tx('700', 15, t.colors.muted)}>{PREFIX.trim()} …</RNText>
                </View>
              )}
            </View>
          </View>
        }
        actions={
          <>
            <ActionBar
              hint={
                desktop
                  ? (missing ?? undefined)
                  : missing
                    ? <RNText style={tx('500', 12, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>{missing}</RNText>
                    : undefined
              }
            >
              <PrimaryButton label={loaded ? 'Save changes' : 'Publish service'} onPress={() => void save()} busy={busy} style={{ marginTop: gap(24) }} />
              {desktop ? promote : null}
              {desktop ? takeDown : null}
            </ActionBar>
            {desktop ? null : promote}
            {desktop ? null : takeDown}
          </>
        }
      >
        {desktop ? null : <RNText style={tx('400', 13, t.colors.muted, { lineHeight: 19 })}>{intro}</RNText>}

        <FormSection first title="What you’ll do" hint={intro}>
          {desktop ? null : label('WHAT YOU’LL DO', 16)}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: gap(8) }}>
            <RNText style={tx('800', 16, t.colors.ink)}>I will</RNText>
            <View style={{ flex: 1 }}>
              <Field
                value={what}
                onChangeText={(v) => setWhat(v.replace(/^i will\s+/i, ''))}
                placeholder="design a logo for your business"
                maxLength={80}
              />
            </View>
          </View>

          <Field
            label="What’s included"
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={800}
            minHeight={110}
            placeholder="E.g. 3 logo concepts, 2 rounds of changes, final files in PNG and SVG."
            style={{ marginTop: gap(18, 16) }}
            error={issue ? contactIssueMessage(issue) : null}
          />
        </FormSection>

        {taskId ? null : (
          <FormSection title="Photos or video" hint="Optional">
            {desktop ? null : label('PHOTOS OR VIDEO · OPTIONAL')}
            <View style={{ marginTop: gap(9) }}>
              <MediaAttach value={media} onChange={setMedia} />
            </View>
          </FormSection>
        )}

        <FormSection title="Price and where you offer this">
          <FieldRow>
            <>
              {desktop ? fieldLabel('Your price (optional)') : label('YOUR PRICE (OPTIONAL)')}
              <View style={{ marginTop: gap(8) }}>
                <Field
                  value={price}
                  onChangeText={(v) => setPrice(wholeText(v, 7))}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  placeholder="e.g. 500"
                  left={<RNText style={tx('700', 15, t.colors.muted)}>₹</RNText>}
                  error={priceNum > 0 && priceNum < 50 ? 'At least ₹50, or leave it empty' : null}
                  hint="Leave empty and people will ask you for a price."
                />
              </View>
            </>
            <>
              {desktop ? fieldLabel('Where you offer this') : label('WHERE YOU OFFER THIS')}
              <View style={{ flexDirection: 'row', flexWrap: desktop ? 'wrap' : 'nowrap', gap: 8, marginTop: gap(9) }}>
                <Pill label="Remote / online" icon="compass" active={remote} onPress={() => setRemote(true)} />
                <Pill label="In person" icon="pin" active={!remote} onPress={() => { setRemote(false); if (!area) setPickArea(true); }} />
              </View>
              {!remote ? (
                <Pressable
                  onPress={() => setPickArea(true)}
                  accessibilityRole="button"
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, padding: 13, borderRadius: 14, borderWidth: 1.5, borderColor: t.colors.line, backgroundColor: t.colors.surface }}
                >
                  <Icon name="pin" size={16} color={t.colors.accentDeep} />
                  <RNText style={tx('500', 14, area ? t.colors.ink : t.colors.muted, { flex: 1 })} numberOfLines={1}>
                    {area ? area.label : 'Pick your area on the map'}
                  </RNText>
                  <RNText style={tx('700', 13, t.colors.accentDeep)}>{area ? 'Change' : 'Pick'}</RNText>
                </Pressable>
              ) : null}
              <RNText style={tx('400', 11, t.colors.muted, { marginTop: 6 })}>
                {remote ? 'Customers anywhere can hire you.' : 'Customers see only the area, never your exact location.'}
              </RNText>
            </>
          </FieldRow>
        </FormSection>

        <FormSection title="Usually delivers in">
          {desktop ? null : label('USUALLY DELIVERS IN')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: gap(9) }}>
            {DELIVERY.map((d) => (
              <Pill key={d} label={d === 1 ? '1 day' : `${d} days`} active={days === d} onPress={() => setDays(d)} />
            ))}
          </View>
        </FormSection>

        <FormSection title="Category">
          {desktop ? null : label('CATEGORY')}
          <View style={{ marginTop: gap(9) }}>
            <SkillPicker kind="category" value={category ? [category] : []} onChange={(v) => setCategory(v[0] ?? null)} max={1} />
          </View>
        </FormSection>

        {!desktop && what.trim() ? (
          <>
            {label(previewLabel)}
            <View style={{ marginTop: 10 }}>{previewCard}</View>
          </>
        ) : null}
      </FormPage>
      <LocationSheet
        visible={pickArea}
        askForDetails={false}
        onCancel={() => setPickArea(false)}
        onPick={(picked) => {
          setPickArea(false);
          if (picked.lat == null || picked.lng == null) return flash('Drop a pin on the map');
          setArea({ label: roughPlace(picked.area || picked.label) ?? 'Your area', lat: picked.lat, lng: picked.lng });
        }}
      />
    </Screen>
  );
}
