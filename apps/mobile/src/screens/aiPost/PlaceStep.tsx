import { View, Text as RNText, Pressable } from 'react-native';
import { ShakeView } from '../../components/ShakeView';
import { Icon } from '../../components/Icon';
import { rupees } from '../../components/kit';
import { tx } from '../../components/primitives';
import { placeNamedInText } from '../../lib/placeFromText';
import type { CtxG } from './useAiPostChrome';

export function renderPlaceStep(s: CtxG) {
  const { t, mode, place, placeSource, remote, setRemote, setShowLoc, price, chooseMode, placePulse, fieldY, heading, label, choice, prompt } = s;
  // The request named a place: no lookup is made, so ask the person to check the area is the right one.
  const named = remote ? null : placeNamedInText(prompt);
  return (
    <>
      {heading('Where, and how to hire', 'Most tasks are near home. Change it if this one isn’t.')}
      {label('WHERE IS THE TASK?')}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {choice('place', !remote, () => setRemote(false), 'pin', 'At a place', 'Someone comes to you, or goes there')}
        {choice('remote', remote, () => setRemote(true), 'compass', 'Remote / online', 'Can be done from anywhere')}
      </View>
      {!remote ? (
        <ShakeView pulse={placePulse} style={{ marginTop: 10 }} onLayout={(e) => (fieldY.current.place = e.nativeEvent.layout.y)}>
        <Pressable
          onPress={() => setShowLoc(true)}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            padding: 14,
            borderRadius: 16,
            borderWidth: place ? 1 : 1.5,
            borderColor: place ? t.colors.line : t.colors.signal,
            backgroundColor: t.colors.surface,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="pin" size={18} color={t.colors.accentDeep} />
          <View style={{ flex: 1 }}>
            {place && placeSource === 'home' ? (
              <RNText style={tx('700', 10.5, t.colors.accentDeep, { letterSpacing: 1.1, marginBottom: 2 })}>HOME</RNText>
            ) : null}
            <RNText style={tx('500', 14, place ? t.colors.ink : t.colors.muted)} numberOfLines={2}>
              {place?.label ?? 'Set where the task is'}
            </RNText>
          </View>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{place ? 'Change' : 'Set'}</RNText>
        </Pressable>
        {named ? (
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8, lineHeight: 17 })}>
            You wrote “{named}”. Check that the area above is the right one.
          </RNText>
        ) : null}
        </ShakeView>
      ) : null}

      {label('HOW DO YOU WANT TO HIRE?')}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {choice('bids', mode === 'bids', () => chooseMode('bids'), 'users', 'See offers', 'Workers send offers or counteroffers. You pick one')}
        {choice('auto', mode === 'auto', () => chooseMode('auto'), 'bolt', 'Auto-hire', `First offer at or under ${rupees(price)} is accepted`)}
      </View>
      {mode === 'auto' ? (
        <View
          style={{
            marginTop: 12,
            padding: 14,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: t.colors.accentBorder,
            backgroundColor: t.colors.accentSoft,
          }}
        >
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Pay when it is accepted</RNText>
          <RNText style={tx('400', 12, t.colors.accentDeep, { marginTop: 4, lineHeight: 18 })}>
            The first offer at or under your budget is accepted straight away. You then pay for the task, and TaskDrop
            holds the money until you approve the work.
          </RNText>
        </View>
      ) : null}
    </>
  );
}
