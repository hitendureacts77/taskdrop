import { useRef, useState } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import { placeBid } from '../data/api';
import { isNeedsAccount, needAccount } from '../lib/guest';
import { noteFirstAction } from '../lib/appPrompt';
import { isDuplicateOfferError } from '../lib/offerState';
import { noteMyOffer } from '../lib/useMyOffers';
import { takeHomeLine } from '../lib/heldWords';
import { offerSentWords } from '../lib/offerWords';
import { markSafetyCardSeen, needsSafetyCard } from '../lib/safetyCard';
import { reportError } from '../lib/errors';
import { useFees } from '../lib/useFees';
import { ConfirmDialog } from './kit';
import { SafetyCardSheet } from './SafetyCardSheet';
import { formatINR } from './ui';

export type QuickJob = {
  id: string;
  title: string;
  /** The posted price: what a one-tap Accept offers. */
  priceMinor: number;
  /** An auto-hire task: this offer may get the job at once. */
  auto: boolean;
  inPerson: boolean;
};

/**
 * One-tap Accept on a card (review B3): it asks first, then sends the offer at the posted price. Used by the
 * Find work cards and the search result cards, which stay where they are. Before a first in-person job the
 * safety card shows, as on the offer sheet. Draw `dialogs` once on the screen.
 */
export function useQuickOffer({ onSent, onDuplicate }: { onSent?: () => void; onDuplicate: (taskId: string) => void }) {
  const { userId, guest } = useAuth();
  const { celebrate, flash } = useActions();
  const { commission } = useFees();
  const [confirm, setConfirm] = useState<QuickJob | null>(null);
  const [safety, setSafety] = useState<QuickJob | null>(null);
  const sending = useRef(false);
  const acceptRef = useRef<(job: QuickJob) => void>(() => {});

  const accept = (job: QuickJob) => {
    // After the account is made the latest accept runs, not the guest's own.
    if (guest) return needAccount('offer', () => acceptRef.current(job));
    if (!userId) return flash('Sign in to send an offer');
    if (!sending.current) setConfirm(job);
  };
  acceptRef.current = accept;

  const send = async (job: QuickJob, safetySeen = false) => {
    if (!userId || sending.current) return;
    sending.current = true;
    try {
      if (job.inPerson && !safetySeen && (await needsSafetyCard(userId))) return setSafety(job);
      const bid = await placeBid({ taskId: job.id, workerId: userId, priceMinor: job.priceMinor, timeLimitMinutes: 240, mayHire: job.auto });
      noteMyOffer(userId, job.id);
      noteFirstAction();
      celebrate(offerSentWords(`Offer sent at ${formatINR(job.priceMinor)}`, bid.autoHire));
      onSent?.();
    } catch (e) {
      if (isNeedsAccount(e)) return;
      if (isDuplicateOfferError(e)) {
        // One offer per task: the task page shows the sent offer with an edit button.
        noteMyOffer(userId, job.id);
        flash('You already sent an offer for this task. Opening it so you can edit it.');
        onDuplicate(job.id);
        return;
      }
      reportError(e, 'quick-offer');
      flash(e instanceof Error ? e.message : 'Could not send that offer');
    } finally {
      sending.current = false;
    }
  };

  const dialogs = (
    <>
      <ConfirmDialog
        visible={confirm !== null}
        icon="send"
        title="Send this offer?"
        message={
          confirm
            ? [
                `${formatINR(confirm.priceMinor)} for “${confirm.title}”.`,
                takeHomeLine(confirm.priceMinor, commission, formatINR),
                confirm.auto ? 'This task is auto-hire: you may be hired straight away.' : 'You can edit your offer until the customer picks someone.',
              ]
                .filter(Boolean)
                .join('\n')
            : ''
        }
        confirmLabel="Send offer"
        cancelLabel="Not now"
        onConfirm={() => {
          const job = confirm;
          setConfirm(null);
          if (job) void send(job);
        }}
        onCancel={() => setConfirm(null)}
      />
      <SafetyCardSheet
        visible={safety !== null}
        doneLabel="Got it, send my offer"
        onClose={() => setSafety(null)}
        onDone={() => {
          const job = safety;
          setSafety(null);
          if (userId) void markSafetyCardSeen(userId);
          if (job) void send(job, true);
        }}
      />
    </>
  );

  return { accept, dialogs };
}
