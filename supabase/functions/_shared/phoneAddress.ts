/**
 * The sign-in address of a phone account: a placeholder built from its number, because a phone account has no email of
 * its own. It is on a reserved name (RFC 2606), so it is never a real email: nothing is ever sent to it, and it is never
 * handed to another service as one. The database builds the same address in private.phone_sign_in_address (migration
 * 410); the SQL test phone_sign_in_address_410 and phoneAddress.test.ts hold the two together.
 *
 * Accounts made earlier are on EARLIER_PHONE_DOMAIN until the deploy moves them (migration 411), so reading code
 * accepts both and only `phoneAddress` decides what a new account gets.
 */
export const PHONE_DOMAIN = "phone.taskdrop.invalid";
export const EARLIER_PHONE_DOMAIN = "phone.taskdrop.app";

/** The address a new phone account is made on, from its 10 digits. */
export const phoneAddress = (phone: string): string => `p${phone}@${PHONE_DOMAIN}`;

/** Both forms an existing account may be on, the current one first. */
export const phoneAddressForms = (phone: string): string[] => [phoneAddress(phone), `p${phone}@${EARLIER_PHONE_DOMAIN}`];

/** Is this one of our placeholder addresses, and not a person's own email? */
export const isPlaceholderAddress = (email: string | null | undefined): boolean =>
  /@([a-z0-9-]+\.)*taskdrop\.(app|invalid)$/i.test((email ?? "").trim());

/** A person's own email, or null when the account only has a placeholder. Use this before giving an email to anyone. */
export const ownEmail = (email: string | null | undefined): string | null =>
  email && !isPlaceholderAddress(email) ? email : null;
