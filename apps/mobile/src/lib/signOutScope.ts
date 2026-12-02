/**
 * Which sessions a sign-out ends. supabase-js ends every device's session when no scope is given, so a plain
 * "Sign out" used to sign the person out everywhere (1 Dec 2026). Pure, tested in Node (signOutScope.test.ts).
 */
export type SignOutOptions = {
  /** Every phone and browser: "Sign out of all devices", and an account the age check turned away. */
  everywhere?: boolean;
};

export function signOutScope(opts?: SignOutOptions): 'local' | 'global' {
  // Only a real `true`: a press event passed straight to signOut must not end other devices' sessions.
  return opts?.everywhere === true ? 'global' : 'local';
}
