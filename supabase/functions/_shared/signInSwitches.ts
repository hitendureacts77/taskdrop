import { MAINTENANCE_FALLBACK, UPDATE_REQUIRED_MESSAGE, parseControls, readClient } from "./controls.ts";

/**
 * The admin panel's sign-in switches (migration 092), for the auth functions
 * (phone-auth, password-auth) that sit outside the api function. Google
 * sign-in goes straight through Supabase and can only be hidden in the app.
 *
 * Returns the message to refuse with, or null to carry on. If the switches
 * cannot be read the person is let through: an outage of the switches must not
 * lock everyone out.
 *
 * WhatsApp sign-in (plan S.6) is the one exception: it is off unless the admin
 * switched it on, so a missing switch or unreadable switches refuse it. The
 * other doors stay open, so nobody is locked out by that.
 */
export type SignInKind = "phone" | "password" | "signup" | "whatsapp";

export const WHATSAPP_OFF = "Signing in with WhatsApp is switched off for now. Please try another way.";

export async function signInRefusal(
  db: { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> },
  headers: { get(name: string): string | null },
  kind: SignInKind,
): Promise<string | null> {
  try {
    const client = readClient(headers);
    const { data, error } = await db.rpc("get_app_controls", { p_platform: client.platform, p_version: client.appVersion });
    const c = error ? null : parseControls(data);
    if (!c) return kind === "whatsapp" ? WHATSAPP_OFF : null;
    if (c.maintenance) return c.maintenance_message?.trim() || MAINTENANCE_FALLBACK;
    if (c.update_required) return UPDATE_REQUIRED_MESSAGE;
    if (kind === "signup" && !c.signups_open) return "New sign-ups are paused for now. Please try again later.";
    if (kind === "phone" && !c.signin_phone) return "Signing in with a mobile number is switched off for now. Please try another way.";
    if (kind === "password" && !c.signin_password) return "Signing in with a password is switched off for now. Please try another way.";
    if (kind === "whatsapp" && !c.signin_whatsapp) return WHATSAPP_OFF;
    return null;
  } catch (e) {
    console.error("sign-in switches unavailable", e);
    return kind === "whatsapp" ? WHATSAPP_OFF : null;
  }
}
