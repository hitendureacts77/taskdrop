import { Pressable, Text as RNText } from 'react-native';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import type { TicketCategory } from '../lib/supportTicket';

/**
 * "Get help with this task": opens Contact support with the task and the topic
 * already filled in (support top-notch, Piece A). Only for a task the person
 * posted or is working on: the server refuses a link to anyone else's task.
 */
export function HelpWithTask({
  taskId,
  title,
  topic = 'task',
  label = 'Get help with this task',
  align = 'center',
}: {
  taskId: string | null | undefined;
  title?: string | null;
  topic?: TicketCategory;
  label?: string;
  align?: 'center' | 'start';
}) {
  const t = useTheme();
  const { go } = useNav();
  if (!taskId) return null;
  return (
    <Pressable
      onPress={() => go('contact', { taskId, taskTitle: title ?? '', topic })}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={{ alignSelf: align === 'center' ? 'center' : 'flex-start', marginTop: 8, padding: 8 }}
    >
      <RNText style={tx('700', 13, t.colors.accentDeep)}>{label}</RNText>
    </Pressable>
  );
}

/** "Problem with a payment?" on the Wallet and Money screens: Contact support with the topic Payment picked. */
export function PaymentProblemLink() {
  const t = useTheme();
  const { go } = useNav();
  return (
    <Pressable
      onPress={() => go('contact', { topic: 'payment' })}
      accessibilityRole="button"
      accessibilityLabel="Problem with a payment?"
      hitSlop={6}
      style={{ alignSelf: 'center', marginTop: 16, padding: 8 }}
    >
      <RNText style={tx('700', 13, t.colors.accentDeep)}>Problem with a payment?</RNText>
    </Pressable>
  );
}
