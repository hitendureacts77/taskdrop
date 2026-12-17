import { useEffect, useRef, useState } from 'react';
import { MIN_SIGNUP_AGE } from '@taskdrop/rules';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { ConfirmDialog } from './kit';
import { guestAdult } from '../lib/guest';
import { ageLock } from '../data/age';
import { sharedLinkDoor } from '../lib/guestAdult';

/**
 * H68 for shared links: someone signed out who opens a shared task, profile or ideas link lands on the page, not on the
 * sign-in page, so the "I am 18 or older" question is asked here, over the page, with the same words as on the sign-in
 * page. The answer is the same one stored on the device (lib/guestAdult.ts). Confirming leaves them on the page they
 * opened; "Go back" (or an under-18 lock on the device) sends them to the sign-in page instead, so the page is never
 * read without the question. Signed-in people and guests are never asked, and neither are the legal, help, sign-in,
 * download or payment pages (sharedLinkDoor). The page itself, and its metadata, are not touched. Renders only the dialog.
 */
export function GuestAgeGate() {
  const { ready, session, guest } = useAuth();
  const { screen, reset } = useNav();
  const [asking, setAsking] = useState(false);
  // Answered in this visit: with storage blocked the answer is not kept, so it must not be asked again at every page.
  const answered = useRef(false);
  const signedIn = Boolean(session);

  useEffect(() => {
    if (!ready || answered.current || signedIn || guest) {
      setAsking(false);
      return;
    }
    let live = true;
    void (async () => {
      const door = sharedLinkDoor({ screen, signedIn, guest, locked: await ageLock.isLocked(), confirmed: await guestAdult.confirmed() });
      if (!live) return;
      if (door === 'refused') reset('welcome');
      else setAsking(door === 'ask');
    })();
    return () => {
      live = false;
    };
  }, [ready, screen, signedIn, guest, reset]);

  return (
    <ConfirmDialog
      visible={asking}
      title={`Are you ${MIN_SIGNUP_AGE} or older?`}
      message={`You need to be ${MIN_SIGNUP_AGE} or older to use TaskDrop.`}
      confirmLabel={`I am ${MIN_SIGNUP_AGE} or older`}
      onConfirm={() => {
        answered.current = true;
        setAsking(false);
        void guestAdult.confirm();
      }}
      onCancel={() => {
        setAsking(false);
        reset('welcome');
      }}
    />
  );
}
