import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The "New here? How TaskDrop works" card on Hire Home (review fix A4). Setup's finish switches it on for the new
 * account ('show'); the X on the card closes it for good ('closed'). One mark per account, on this device, so an
 * older account never sees a card that says "New here".
 */
const key = (userId: string) => `taskdrop.walk.card.v1.${userId}`;

export async function loadNewHereCard(userId: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(key(userId))) === 'show';
  } catch {
    return false;
  }
}

export async function setNewHereCard(userId: string, value: 'show' | 'closed'): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId), value);
  } catch {
    // Not remembered: the card shows once more (or not at all), which is harmless.
  }
}
