import type { AutoHire } from './offerWords';

/** First name for the sheet ("Meera P" -> "Meera"); "the customer" when the name is not known. */
export function firstName(name: string | null | undefined): string {
  const n = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return n && n.toLowerCase() !== 'customer' ? n : 'the customer';
}

/**
 * The words on the "Offer sent" sheet that both offer forms end on (review B6). The server's hire answer is read
 * back, never guessed: a hired offer says so, a missed or unknown one says where to look.
 */
export function offerSentCopy(
  poster: string,
  amount: string,
  counter = false,
  autoHire?: AutoHire,
): { pill: string; title: string; body: string } {
  const who = firstName(poster);
  const name = who === 'the customer' ? 'the customer' : who;
  const pill = autoHire === 'hired' ? 'You’re hired' : counter ? 'Counteroffer sent' : 'Offer sent';
  const title = `${amount} sent to ${name}`;
  const body =
    autoHire === 'hired'
      ? 'The customer pays next. You’ll get an alert when it’s time to start.'
      : autoHire === 'missed'
        ? 'You’re not hired yet. You’ll get an alert if the customer picks you.'
        : autoHire === 'unknown'
          ? 'Check My work to see if you’re hired. You’ll get an alert when the customer replies.'
          : `You’ll get an alert when ${name} replies. Most replies come within an hour.`;
  return { pill, title, body };
}
