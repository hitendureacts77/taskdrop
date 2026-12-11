import { friendlyMessage, readRefusal, refusalError } from '../../lib/errors';
import { clientHeaders } from '../../lib/appInfo';
import { FUNCTIONS_REGION, supabase } from '../../lib/supabase';
import { count, log } from '../../lib/monitoring';
import { noteChange } from '../../lib/freshness';
import type { PayeeStatus, InviteRoundStatus } from './money';

export type PaymentLink = { paymentId: string; url: string; amountMinor: number };

export type PaymentCheck = {
  status: 'created' | 'paid' | 'cancelled';
  funded: boolean;
};

/** The reason our payment function gave, from the body supabase-js tucks away on a non-2xx. */
export async function functionError(error: unknown, fallback: string): Promise<Error> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try {
      // Either refusal shape, read the same way (lib/errors.ts readRefusal, F15): the code and "may retry" travel with it.
      const refusal = readRefusal(await context.clone().json());
      if (refusal) return refusalError(refusal);
    } catch {
      /* not JSON — fall through */
    }
  }
  return new Error(friendlyMessage({ message: error instanceof Error ? error.message : '' }, fallback));
}

export async function createPaymentLink(input: {
  purpose: 'promotion';
  /** The pending campaign from startPromotion. The server prices it. */
  promotionId: string;
  returnUrl?: string;
}): Promise<PaymentLink> {
  const { data, error } = await supabase.functions.invoke('razorpay', {
    region: FUNCTIONS_REGION,
    headers: clientHeaders(),
    body: { action: 'create-link', ...input },
  });
  if (error) {
    log.error('payment link request failed', { purpose: input.purpose });
    throw await functionError(error, 'Could not start the payment. Nothing was charged. Please try again in a few minutes.');
  }
  const out = data as { paymentId?: string; url?: string; amountMinor?: number; error?: string };
  if (out.error) {
    log.error('payment link refused', { purpose: input.purpose });
    throw new Error(out.error);
  }
  if (!out.paymentId || !out.url) {
    log.error('payment link reply had no link', { purpose: input.purpose });
    throw new Error('Could not start the payment. Nothing was charged. Please try again in a few minutes.');
  }
  log.info('payment link opened', { purpose: input.purpose, paymentId: out.paymentId });
  count('payment.link_opened', { purpose: input.purpose });
  return {
    paymentId: out.paymentId,
    url: out.url,
    amountMinor: Number(out.amountMinor ?? 0),
  };
}

/** One call to the `money` function. Plain-words errors from the server are passed on as they are. */
export async function callMoney<T>(body: Record<string, unknown>, failed: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('money', {
    region: FUNCTIONS_REGION,
    headers: clientHeaders(),
    body,
  });
  // Money may have moved: what other screens read before is out of date (lib/freshness.ts).
  noteChange();
  if (error) {
    // Never log the body: payout set-up carries a PAN and a bank or UPI id.
    log.error('money request failed', { action: String(body.action) });
    throw await functionError(error, failed);
  }
  const refusal = readRefusal(data);
  if (refusal) throw refusalError(refusal);
  return data as T;
}

export type MoneyCheckout =
  | { ok: true; status: 'held' }
  | {
      ok: true;
      status: 'awaiting_payment';
      holdId: string;
      provider: string;
      chargedMinor: number;
      workerShareMinor: number;
      simulated: boolean;
      checkout: { url?: string; html?: string };
    };

/** Start paying for a hired task: the payment company's checkout, or "already held". */
export const moneyCheckout = (taskId: string, returnUrl: string) =>
  callMoney<MoneyCheckout>({ action: 'checkout', taskId, returnUrl }, 'Could not start the payment. Nothing was charged. Please try again in a few minutes.');

export type InviteCheckout =
  | { ok: true; status: InviteRoundStatus }
  | { ok: true; status: 'awaiting_payment'; fundId: string; provider: string; chargedMinor: number; simulated: boolean; checkout: { url?: string; html?: string } };

/** 292: pay for an invite round. The money is only authorised until a helper accepts. */
export const moneyFundCheckout = (taskId: string, returnUrl: string) =>
  callMoney<InviteCheckout>({ action: 'fund-checkout', taskId, returnUrl }, 'Could not start the payment. Nothing was charged. Please try again in a few minutes.');

/** 292: did the invite payment go through? On staging, `simulate` is the test payment itself. */
export const moneyFundSync = (taskId: string, simulate = false) =>
  callMoney<{ ok?: boolean; status: string }>(
    simulate ? { action: 'fund-sync', taskId, simulate: true } : { action: 'fund-sync', taskId },
    'Could not check the payment',
  );

/** Ask whether the payment arrived. On staging, `simulate` is the test payment itself. */
export const moneySync = (taskId: string, simulate = false) =>
  callMoney<{ ok?: boolean; status: string }>(
    simulate ? { action: 'sync', taskId, simulate: true } : { action: 'sync', taskId },
    'Could not check the payment',
  );

export type PayoutSetupInput = {
  name: string;
  pan: string;
  method: 'upi' | 'bank';
  upi?: string;
  accountNumber?: string;
  ifsc?: string;
};
/** Goes straight to the payment company. The caller must clear its form afterwards; nothing is kept here. */
export const moneyPayoutSetup = (input: PayoutSetupInput) =>
  callMoney<{ ok?: boolean; status: PayeeStatus; hint?: string | null }>({ action: 'payout-setup', ...input }, 'Could not save your payout details. Please try again.');

export const moneyPayoutStatus = () =>
  callMoney<{ status: PayeeStatus; hint?: string | null }>({ action: 'payout-status' }, 'Could not check your payout set-up');

/** Run this task's waiting release or refund now. Fire and forget: the server retries on its own. */
export function moneySettle(taskId: string): void {
  void callMoney({ action: 'settle', taskId }, 'settle failed').catch(() => {
    /* the server's own schedule picks it up */
  });
}

export async function syncPayment(paymentId: string): Promise<PaymentCheck> {
  const { data, error } = await supabase.functions.invoke('razorpay', {
    region: FUNCTIONS_REGION,
    body: { action: 'sync', paymentId },
  });
  // A payment found paid funds a task or a promotion: what other screens read before is out of date.
  noteChange();
  if (error) {
    log.error('payment check failed', { paymentId });
    throw await functionError(error, 'Could not check the payment');
  }
  const out = data as { status?: string; funded?: boolean; error?: string };
  if (out.error) {
    log.error('payment check refused', { paymentId });
    throw new Error(out.error);
  }
  // Paid but the task is not funded is the case a poster gets stuck on.
  if (out.status === 'paid' && !out.funded) log.warn('payment paid but task not funded yet', { paymentId });
  return {
    status: (out.status as 'created' | 'paid' | 'cancelled') ?? 'created',
    funded: Boolean(out.funded),
  };
}

// ------------------------------------------------------------- listings -----

