import { type Op, bool, oneOf, str, take } from "../core.ts";
import { PUSH_PLATFORMS, noteDevice } from "./shared.ts";

/** Account deletion, sessions, push tokens and devices. */
export const ACCOUNT_OPS: Record<string, Op> = {
  /**
   * Delete the caller's account (migration 087). The database empties it and
   * signs it out everywhere in one transaction, then hands back the storage
   * paths that no kept record needs; those go with the service role, because
   * the caller's own token stops working the moment the sessions are gone.
   */
  deleteMyAccount: async (ctx, a) => {
    const out = take<{ files?: unknown }>(await ctx.db.rpc("delete_my_account", {
      p_confirm: str(a, "confirm", 40),
    }));
    const files = Array.isArray(out?.files) ? out.files.filter((p): p is string => typeof p === "string") : [];
    if (files.length && ctx.removeOwnFiles) await ctx.removeOwnFiles(files);
    return { deleted: true };
  },

  /**
   * End the caller's sessions (migration 142). { all: true } ends every one including this device ("Sign out of all
   * devices"); { all: false } keeps this device (after a password change). The cutoff is written in the same step, so
   * the other devices' tokens stop working on their next call.
   */
  endMySessions: async (ctx, a) => {
    const all = bool(a, "all");
    const ended = take<number>(await ctx.db.rpc("end_my_sessions", { p_all: all }));
    return { ended: Number(ended ?? 0) };
  },

  registerPushToken: async (ctx, a) => {
    take(await ctx.db.rpc("register_push_token", {
      p_token: str(a, "token", 300),
      p_platform: oneOf(a, "platform", PUSH_PLATFORMS),
    }));
    // Which phone this is (platform, app version, OS, last seen). Newer
    // builds say; older ones simply don't, and registering still works.
    if (a.installId != null) {
      try {
        await noteDevice(ctx, a, true);
      } catch {
        /* a device record must never undo a registered token */
      }
    }
    return null;
  },

  /** Sign-out: this phone stops getting the signed-out person's alerts. Only the caller's own row can go (RLS + the user_id filter). */
  forgetPushToken: async ({ db, userId }, a) => {
    take(await db.from("push_tokens").delete().eq("token", str(a, "token", 300)).eq("user_id", userId));
    return null;
  },

  /** "This install is on this app version and OS, and was just seen." Once per start-up, on every platform. */
  recordDevice: async (ctx, a) => {
    await noteDevice(ctx, a, bool(a, "push"));
    return null;
  },
};
