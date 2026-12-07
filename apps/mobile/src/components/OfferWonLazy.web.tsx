import { useEffect, useState, type ComponentType } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { afterDraw } from '../lib/afterDraw';

/**
 * Website only: the "You won the offer!" popup is fetched after the first screen is drawn, for signed-in people, so it
 * stays out of the first script (scripts/check-web-size.mjs). A failed download just means no popup this time.
 */
export function OfferWonLazy() {
  const { userId, guest } = useAuth();
  const on = Boolean(userId) && !guest;
  const [Host, setHost] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!on || Host) return;
    let live = true;
    const cancel = afterDraw(() => {
      void import('./OfferWonHost').then((m) => live && setHost(() => m.OfferWonHost)).catch(() => {});
    });
    return () => {
      live = false;
      cancel();
    };
  }, [on, Host]);
  return Host ? <Host /> : null;
}
