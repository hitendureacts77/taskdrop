import { type ViewStyle, type StyleProp } from 'react-native';
import { StateBlock } from './StateBlock';

/**
 * What a list shows when it could not be loaded (no connection, a server hiccup).
 * Never show an EmptyState for that: "No tasks yet" tells a person with twenty
 * tasks that they have none.
 */
export function LoadFailed({
  onRetry,
  title = 'Couldn’t load this',
  style,
}: {
  onRetry: () => void;
  title?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return <StateBlock kind="error" title={title} actionLabel="Try again" onAction={onRetry} style={style} />;
}
