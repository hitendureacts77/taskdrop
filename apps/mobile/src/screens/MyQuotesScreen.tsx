import { useEffect } from 'react';
import { Screen } from '../components/ui';
import { Shimmer } from '../components/kit';
import { useNav } from '../providers/NavProvider';

/**
 * "Work for you" used to be its own screen; it is now the "For you" chip on Find work (review B7), so it shows the
 * same jobs once. This keeps the old route and deep link (/work-for-you) working: it opens Find work with For you
 * picked, in place of itself so Back does not return to a blank screen.
 */
export function MyQuotesScreen() {
  const { replace } = useNav();
  useEffect(() => {
    replace('explore', { lens: 'you' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Screen>
      <Shimmer height={96} style={{ marginTop: 24 }} />
    </Screen>
  );
}
