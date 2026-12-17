import { useRef, useState } from 'react';
import { BackButton, PrimaryButton, rupees } from '../components/kit';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { PostPreviewCard } from '../components/PostPreviewCard';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { useLayout } from '../lib/layout';
import { areaOfPlace, roughPlace } from '../lib/place';
import { View, Text as RNText, Pressable, TextInput, type TextStyle } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { AmountField } from '../components/AmountField';
import { MAX_PRICE_INR, maxPriceNote } from '../lib/limits';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { isNeedsAccount, needAccount } from '../lib/guest';
import { createTask } from '../data/api';
import { DateTimeSheet, formatDeadline } from '../components/DateTimeSheet';
import { LocationSheet } from '../components/LocationSheet';
import { MapPicker } from '../components/MapPicker';
import { MediaAttach } from '../components/MediaAttach';
import type { TaskMedia } from '../lib/media';
import { tx } from '../components/primitives';
import { KeyboardSafe } from '../components/KeyboardSafe';

/**
 * Placeholder text for the title and details fields.
 *
 * These used to be finished-looking sample posts — "Vintage 35mm film camera",
 * "Working SLR, clean viewfinder, tested shutter" — which read as a filled-in
 * form even though the value was empty. People reported the fields as
 * auto-populated, and they were right to: a placeholder that looks like real
 * content is one.
 *
 * A placeholder should ask for something, not demonstrate an answer.
 */
const HINTS = {
  poster: [
    { title: 'What needs doing?', details: 'What is the task, and anything a worker should know before making an offer.' },
    { title: 'What should they find or buy?', details: 'Make, size, condition, budget — whatever narrows it down.' },
    { title: 'What do you need checked?', details: 'Where, when, and what you want them to report back.' },
  ],
  worker: [
    { title: 'What do you do?', details: 'The work you take on, and what makes you worth picking.' },
    { title: 'What do you source?', details: 'What you find, how you check it, and how you hand it over.' },
    { title: 'What can you check on?', details: 'Where you cover and what you can report back.' },
  ],
} as const;

const PILLAR_LABELS = ['SERVICES', 'PRODUCTS', 'LOCAL HELP'];
// The same three, as a tag on the desktop preview.
const PREVIEW_PILLARS = ['Services', 'Products', 'Local help'];
// Chip order -> database enums.
const PILLARS = ['services', 'procurement', 'local_intel'] as const;
// Unique is no longer a flag the poster picks (owner, 3 Dec 2026, option 2): the server marks the Only on TaskDrop
// kinds itself (migration 321), so the flag keeps None or Urgent.
const FLAG_VALUES = ['none', 'urgent'] as const;
// 'urgent' is an ordinary task wanted soon; only the red Emergency sheet posts an emergency.
const FLAGS = ['None', 'Urgent'];
const DURATIONS = [
  { label: '1 day', days: 1 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
];

/** Faint map grid + centre pin, standing in for the markup's CSS gradients.
 *  The place label is editable so the poster can retype their area. */
/**
 * What the chosen location looks like on the form.
 *
 * This used to be a drawn grid with a text box over it: it looked like a map,
 * showed nothing, and let someone type an address that contradicted the pin.
 * Now it is the real map at the real point, and it is read-only — the address
 * is edited where it was set, which is the only place both halves are visible.
 */
function LocationPreview({
  label,
  coords,
  onEdit,
}: {
  label: string;
  coords: { lat: number | null; lng: number | null };
  onEdit: () => void;
}) {
  const t = useTheme();

  if (coords.lat == null || coords.lng == null) {
    return (
      <Pressable
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel="Set the location for this task"
        style={({ pressed }) => ({
          marginTop: 11,
          padding: 16,
          borderRadius: 12,
          backgroundColor: t.colors.surface,
          borderWidth: 1,
          borderStyle: "dashed",
          borderColor: t.colors.line,
          alignItems: "center",
          transform: [{ scale: pressed ? 0.99 : 1 }],
        })}
      >
        <RNText style={tx("700", 14, t.colors.accentDeep)}>Set a location</RNText>
        <RNText style={tx("400", 12, t.colors.muted, { marginTop: 4, textAlign: "center" })}>
          Drop a pin and add the flat number, so a worker can actually find you.
        </RNText>
      </Pressable>
    );
  }

  return (
    <View style={{ marginTop: 11 }}>
      <View style={{ height: 118, borderRadius: 12, overflow: "hidden" }}>
        <MapPicker
          lat={coords.lat}
          lng={coords.lng}
          zoom={16}
          height={118}
          interactive={false}
        />
      </View>
      <Pressable
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel="Change the location"
        style={({ pressed }) => ({
          marginTop: 9,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 9,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={tx("400", 13, t.colors.ink, { flex: 1, lineHeight: 19 })}>{label}</RNText>
      </Pressable>
    </View>
  );
}

export function PostDetailsScreen() {
  const t = useTheme();
  const { params, go, back } = useNav();
  const { mode } = useMode();
  const { celebrate, flash } = useActions();
  const { userId, guest } = useAuth();
  const publishRef = useRef<() => Promise<void>>(async () => {});
  const [busy, setBusy] = useState(false);
  // Desktop web (>= 1024): the form sits on a FormPage card with a live preview beside it. Layout only.
  const { desktop } = useLayout();

  const worker = mode === 'worker';
  const pillar = typeof params.pillar === 'number' ? params.pillar : 0;
  const draft = HINTS[worker ? 'worker' : 'poster'][pillar] ?? HINTS.poster[0];

  // The pillar's draft copy is a prompt, not a value: seeding the fields with it
  // meant tapping Post published the sample task verbatim.
  const [title, setTitle] = useState<string>('');
  const [details, setDetails] = useState<string>('');
  // No default deadline: the poster opens the calendar and picks one.
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  // No assumed area either; blank means the task isn't tied to one.
  const [location, setLocation] = useState('');
  const [locArea, setLocArea] = useState('');
  const [coords, setCoords] = useState<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
  const [showLoc, setShowLoc] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [media, setMedia] = useState<TaskMedia | null>(null);
  const [flag, setFlag] = useState(0);
  const [promoteOn, setPromoteOn] = useState(false);
  const [budgetIdx, setBudgetIdx] = useState(1);
  const durIdx = 1;

  const budgets = worker ? [50, 80, 150] : [80, 150, 300];
  const promoTotal = budgets[budgetIdx]! * DURATIONS[durIdx]!.days;

  const label = (s: string, extra?: TextStyle, color?: string) => (
    <RNText style={tx('400', 11, color ?? t.colors.muted, { letterSpacing: 1.54, ...extra })}>{s}</RNText>
  );

  // Text fields carry the same bordered box as the benchmark and deadline
  // cards below them. A bare underline reads as unfinished next to those, and
  // barely shows at all on the dark theme.
  const fieldBox = {
    ...cardSurface(t, 14),
    paddingHorizontal: 14,
    paddingVertical: 13,
  } as const;

  const publish = async () => {
    if (busy) return;
    const finalTitle = title.trim();
    if (!finalTitle) {
      flash('Give your task a title');
      return;
    }
    if (price === null || price <= 0) {
      flash(worker ? 'Set your rate' : 'Set your budget');
      return;
    }
    if (price > MAX_PRICE_INR) {
      flash(maxPriceNote());
      return;
    }
    if (!worker && !deadline) {
      flash('Pick when this needs to be done by');
      return;
    }
    if (!worker && deadline && deadline.getTime() <= Date.now()) {
      flash('That time has passed. Pick a new one.');
      return;
    }
    if (guest) return needAccount(worker ? 'publish' : 'post', () => publishRef.current());
    setBusy(true);
    try {
      if (!userId) throw new Error('Sign in to post');
      const task = await createTask({
        posterId: userId,
        pillar: PILLARS[pillar] ?? 'services',
        title: finalTitle,
        description: details.trim(),
        // Money is stored in paise.
        benchmarkMinor: price * 100,
        // The chosen deadline is what workers quote against.
        timeLimitMinutes: deadline
          ? Math.max(15, Math.round((deadline.getTime() - Date.now()) / 60000))
          : 24 * 60,
        // The date itself, so the task shows "Complete by" it and gets the date reminders (it was sent only as
        // a length of time, and the posted request read "Any time"). A worker's listing has no date.
        dueAt: !worker && deadline ? deadline.toISOString() : null,
        // Urgent is a poster's signal about a job, so a worker's
        // listing never carries one. The picker is already hidden in worker
        // mode, but the state survives a mode switch made without leaving
        // this form, so pin it here rather than trusting the UI.
        flag: worker ? 'none' : (FLAG_VALUES[flag] ?? 'none'),
        // A worker's listing is a service; a poster's is a request. Each side
        // browses the other's (migration 050).
        kind: worker ? 'service' : 'request',
        media,
        locLabel: location.trim() || null,
        locArea,
        locLat: coords.lat,
        locLng: coords.lng,
      });
      celebrate(
        promoteOn ? 'Published · nudge your placement' : worker ? 'Service published' : 'Task posted',
      );
      // "Will boost right after publishing" means this post: without its id the Promote page opened the
      // list of past promotions instead.
      if (promoteOn) go('promote', { taskId: task.id });
      else go('orders');
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not publish');
    } finally {
      setBusy(false);
    }
  };
  publishRef.current = () => publish();

  // Desktop: the back link and a title go to the page header (BackButton is not drawn there); nothing on a phone.
  const desktopHeader = useDesktopHeaderPortal({ title: worker ? 'Publish a service' : 'Post a task', onBack: back });
  // The phone gaps above each block; on a desktop the FormSection titles space the blocks.
  const gap = (phone: number) => (desktop ? 0 : phone);

  const publishLabel = promoteOn ? 'Publish & promote' : worker ? 'Publish service' : 'Post task';

  // Desktop aside: the post as the other side will see it, filled in as the form is. It only echoes this screen's state.
  const area = coords.lat != null ? roughPlace(location) : null;
  const preview = (
    <PostPreviewCard
      heading={worker ? 'AS CUSTOMERS WILL SEE IT' : 'AS WORKERS WILL SEE IT'}
      title={title}
      titleFallback={draft.title}
      description={details}
      price={price !== null && price > 0 ? rupees(price) : null}
      facts={[
        ...(!worker && deadline ? [{ icon: 'clock' as const, text: `Done by ${formatDeadline(deadline)}` }] : []),
        ...(area ? [{ icon: 'pin' as const, text: area }] : []),
      ]}
      tags={[
        PREVIEW_PILLARS[pillar] ?? '',
        ...(!worker && flag > 0 ? [FLAGS[flag] ?? ''] : []),
        ...(media ? ['With attachment'] : []),
      ].filter(Boolean)}
    />
  );

  return (
    <Screen padded={false}>
      {desktop ? desktopHeader : null}
      <FormPage
        phoneActions="pinned"
        scrollProps={{
          hugContent: true,
          style: { flex: 1 },
          contentContainerStyle: { paddingHorizontal: 20, paddingTop: 8 },
          showsVerticalScrollIndicator: false,
        }}
        aside={preview}
        actions={
          desktop ? (
            <ActionBar>
              <PrimaryButton label={publishLabel} onPress={() => void publish()} busy={busy} />
            </ActionBar>
          ) : (
      <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24 }}>
        <Pressable
          accessibilityRole="button"
          onPress={publish}
          style={({ pressed }) => ({
            backgroundColor: t.colors.btn,
            borderRadius: 999,
            paddingVertical: 16,
            alignItems: 'center',
            shadowColor: t.colors.accent,
            shadowOpacity: 0.35,
            shadowRadius: 22,
            shadowOffset: { width: 0, height: 8 },
            elevation: 6,
            transform: [{ scale: pressed ? 0.96 : 1 }],
          })}
        >
          <RNText style={tx('700', 16, t.colors.onAccent)}>
            {publishLabel}
          </RNText>
        </Pressable>
      </KeyboardSafe>
          )
        }
      >
        {desktop ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <BackButton onBack={back} />
        </View>
        )}

        <RNText style={tx('700', 10, t.colors.accentDeep, { letterSpacing: 1.6, marginTop: desktop ? 0 : 16, ...(desktop ? { marginBottom: 16 } : null) })}>
          {PILLAR_LABELS[pillar]}
        </RNText>

        <FormSection first title="Title">
        {desktop ? null : label('TITLE', { marginTop: 18 })}
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={draft.title}
          placeholderTextColor={t.colors.muted}
          style={tx('400', 17, t.colors.ink, { ...fieldBox, marginTop: gap(9) })}
        />
        </FormSection>

        <FormSection title="Details">
        {desktop ? null : label('DETAILS', { marginTop: 18 })}
        <TextInput
          value={details}
          onChangeText={setDetails}
          multiline
          placeholder={draft.details}
          placeholderTextColor={t.colors.muted}
          // Typed text is `ink`, not `muted` — the value a person just wrote
          // has to read as strongly as any other content on the form.
          style={tx('400', 14, t.colors.ink, {
            ...fieldBox,
            marginTop: gap(9),
            minHeight: 92,
            lineHeight: 21.7,
            textAlignVertical: 'top',
          })}
        />
        </FormSection>

        <FormSection title="Photos or video" hint="Optional">
        {desktop ? null : label('PHOTOS OR VIDEO · OPTIONAL', { marginTop: 18 })}
        <MediaAttach value={media} onChange={setMedia} />
        </FormSection>

        <FormSection title={worker ? 'Your rate' : 'Budget and deadline'}>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: gap(18) }}>
          <View
            style={{
              flex: 1,
              ...cardSurface(t, 14),
              padding: 13,
            }}
          >
            {label(worker ? 'YOUR RATE' : 'BUDGET', {}, t.colors.muted)}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Lower the amount by ₹100"
                onPress={() => setPrice((p) => Math.max(100, (p ?? 100) - 100))}
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: t.colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <RNText style={tx('400', 15, t.colors.ink)}>−</RNText>
              </Pressable>
              <AmountField
                rupees={price}
                onChangeRupees={setPrice}
                min={100}
                max={MAX_PRICE_INR}
                placeholder="0"
                // minWidth:0 lets the field shrink inside the half-width card so
                // the "+" stepper never gets pushed out of view.
                style={tx('800', 18, t.colors.accentDeep, { flex: 1, minWidth: 0 })}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Raise the amount by ₹100"
                onPress={() => setPrice((p) => Math.min(MAX_PRICE_INR, (p ?? 0) + 100))}
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: t.colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <RNText style={tx('400', 15, t.colors.ink)}>+</RNText>
              </Pressable>
            </View>
            {price !== null && price >= MAX_PRICE_INR ? (
              <RNText style={tx('600', 11, t.colors.muted, { marginTop: 4 })}>{maxPriceNote()}</RNText>
            ) : null}
          </View>

          {!worker && (
            <View
              style={{
                flex: 1,
                backgroundColor: t.colors.surface,
                borderWidth: 1,
                borderColor: t.colors.accent,
                borderRadius: 12,
                padding: 13,
              }}
            >
              {label('COMPLETE BY ·', {}, t.colors.accentDeep)}
              <Pressable accessibilityRole="button" onPress={() => setShowDate(true)} hitSlop={6}>
                <RNText
                  style={tx('700', 15, deadline ? t.colors.ink : t.colors.muted, { marginTop: 8 })}
                >
                  {deadline ? formatDeadline(deadline) : 'Not set'}
                </RNText>
                <RNText style={tx('400', 11, t.colors.accentDeep, { marginTop: 3 })}>
                  {deadline ? 'Tap to change' : 'Tap to pick'}
                </RNText>
              </Pressable>
            </View>
          )}
        </View>

        {!worker && (
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 9 })}>
            Required · workers plan their offers around this deadline.
          </RNText>
        )}
        </FormSection>

        <FormSection title="Location">
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: desktop ? 'flex-end' : 'space-between',
            marginTop: gap(18),
          }}
        >
          {desktop ? null : label('LOCATION')}
          <Pressable accessibilityRole="button" onPress={() => setShowLoc(true)} hitSlop={8}>
            <RNText style={tx('600', 13, t.colors.accentDeep)}>
              {coords.lat != null ? 'Change' : 'Set location'}
            </RNText>
          </Pressable>
        </View>
        <LocationPreview label={location} coords={coords} onEdit={() => setShowLoc(true)} />
        </FormSection>

        {!worker && (
          <FormSection title="Flag" hint="Optional">
            {desktop ? null : label('FLAG · OPTIONAL', { marginTop: 18 })}
            <View style={{ flexDirection: 'row', gap: 9, marginTop: gap(11) }}>
              {FLAGS.map((f, i) => {
                const on = flag === i;
                const hue = i === 1 ? t.colors.signal : t.colors.line;
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={f}
                    onPress={() => setFlag(i)}
                    style={({ pressed }) => ({
                      borderRadius: 999,
                      paddingVertical: 8,
                      paddingHorizontal: 14,
                      borderWidth: 1,
                      borderColor: on ? hue : t.colors.line,
                      backgroundColor: on ? t.colors.surface2 : 'transparent',
                      transform: [{ scale: pressed ? 0.96 : 1 }],
                    })}
                  >
                    <RNText
                      style={tx('600', 12, on ? (i === 0 ? t.colors.ink : i === 1 ? t.colors.signalDeep : hue) : t.colors.muted)}
                    >
                      {f}
                    </RNText>
                  </Pressable>
                );
              })}
            </View>
          </FormSection>
        )}

        <FormSection>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            justifyContent: 'space-between',
            marginTop: gap(18),
            padding: 14,
            ...cardSurface(t, 14),
          }}
        >
          <View style={{ flex: 1 }}>
            {label('PROMOTE · OPTIONAL', {}, t.colors.accentDeep)}
            <RNText style={tx('700', 15, t.colors.ink, { marginTop: 5 })}>
              {worker ? 'Promote my service' : 'Promote my task'}
            </RNText>
            <RNText style={tx('400', 11, t.colors.muted, { marginTop: 3, lineHeight: 16 })}>
              {promoteOn
                ? 'Will boost right after you publish. Pause or stop any time.'
                : 'Reach more people. Pause or stop any time.'}
            </RNText>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Promote this post"
            aria-checked={promoteOn}
            onPress={() => setPromoteOn((v) => !v)}
            style={{
              width: 42,
              height: 24,
              borderRadius: 999,
              padding: 3,
              backgroundColor: promoteOn ? t.colors.accent : t.colors.line,
              justifyContent: 'center',
            }}
          >
            <View
              style={{
                width: 18,
                height: 18,
                borderRadius: 999,
                backgroundColor: '#FFFFFF',
                transform: [{ translateX: promoteOn ? 18 : 0 }],
              }}
            />
          </Pressable>
        </View>

        {promoteOn && (
          <View
            style={{
              marginTop: 10,
              padding: 13,
              backgroundColor: t.colors.accentSoft,
              borderWidth: 1,
              borderColor: t.colors.accentBorder,
              borderRadius: 12,
            }}
          >
            {label('DAILY BUDGET', {}, t.colors.accentDeep)}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 9 }}>
              {budgets.map((b, i) => {
                const on = budgetIdx === i;
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={b}
                    onPress={() => setBudgetIdx(i)}
                    style={({ pressed }) => ({
                      flex: 1,
                      borderRadius: 10,
                      paddingVertical: 10,
                      alignItems: 'center',
                      backgroundColor: on ? t.colors.accentSoft : 'transparent',
                      borderWidth: 1,
                      borderColor: on ? t.colors.accent : t.colors.line,
                      transform: [{ scale: pressed ? 0.96 : 1 }],
                    })}
                  >
                    <RNText style={tx('600', 13, on ? t.colors.ink : t.colors.muted)}>₹{b}</RNText>
                  </Pressable>
                );
              })}
            </View>
            <RNText style={tx('400', 12, t.colors.accentDeep, { marginTop: 9 })}>
              Will boost right after publishing · ₹{promoTotal.toLocaleString('en-IN')} over{' '}
              {DURATIONS[durIdx]!.label}
            </RNText>
          </View>
        )}
        </FormSection>
      </FormPage>

      <DateTimeSheet
        visible={showDate}
        initial={deadline ?? undefined}
        onCancel={() => setShowDate(false)}
        onConfirm={(d) => {
          setDeadline(d);
          setShowDate(false);
        }}
      />

      <LocationSheet
        visible={showLoc}
        onCancel={() => setShowLoc(false)}
        onPick={(place) => {
          setLocation(place.label);
          setLocArea(areaOfPlace(place) ?? '');
          setCoords({ lat: place.lat, lng: place.lng });
          setShowLoc(false);
        }}
      />
    </Screen>
  );
}
