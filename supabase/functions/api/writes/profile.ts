import { type Op, OpError, RESERVED_USERNAMES, bad, bool, coordOrNull, int, nowIso, oneOf, rows, rpcOp, str, strOrNull, strings, USERNAME_REQUIRED_MESSAGE } from "../core.ts";
import { assertOwnImage, isMediaRef } from "../media.ts";
import { PROFILE_LIMITS } from "../../_shared/rules.ts";
import { PROFILE_OWNER_SELECT } from "../columns.ts";
import { profileRefusal, refuseContacts, refuseContactsInLabels, assertOwnFolder, refuseHiddenContacts, refuseContactInName, splitPlace, spotOf } from "./shared.ts";

/** Profile, presence, map sharing and age. */
export const PROFILE_WRITE_OPS: Record<string, Op> = {
  /** A helper's own weekly earnings goal (Streaks). Null clears it. */
  setWeeklyGoal: async (ctx, a) => {
    const goal = a.goalMinor == null ? null : int(a, "goalMinor", 0, 100_000_000);
    const row = rows(
      await ctx.db.from("profiles").update({ weekly_goal_minor: goal }).eq("id", ctx.userId).select("weekly_goal_minor"),
    )[0];
    if (!row) throw new OpError("Could not save your goal", "NOT_FOUND");
    return row;
  },

  // ---- profile ----
  /** The setup/profile screen's fields. Only these columns, only your own row. */
  updateProfile: async (ctx, a) => {
    const patch: Record<string, unknown> = {};
    if (a.displayName !== undefined) {
      refuseContactInName(a.displayName);
      patch.display_name = str(a, "displayName", 80);
    }
    if (a.skills !== undefined) {
      const skills = strings(a, "skills", PROFILE_LIMITS.MAX_SKILLS);
      refuseContactsInLabels(skills);
      patch.skills = skills;
    }
    // A saved place is public on a profile: the area only, never the door number.
    if (a.locLabel !== undefined) {
      const label = splitPlace(strOrNull(a, "locLabel", 200)).label;
      refuseContactsInLabels([label]);
      patch.loc_label = label;
    }
    if (a.locLat !== undefined) patch.loc_lat = coordOrNull(a, "locLat", 90);
    if (a.locLng !== undefined) patch.loc_lng = coordOrNull(a, "locLng", 180);
    if (a.avatarUrl !== undefined) {
      patch.avatar_url = strOrNull(a, "avatarUrl", 500);
      if (isMediaRef(patch.avatar_url)) await assertOwnImage(ctx, patch.avatar_url, ["avatar"]);
      // The photo of a Google sign-in is the one outside link taken (migration 417); a storage path must be the caller's own (B59).
      else if (typeof patch.avatar_url === "string" && !/^https:\/\/lh[0-9]\.googleusercontent\.com\//.test(patch.avatar_url)) {
        assertOwnFolder(ctx, patch.avatar_url, "avatarUrl");
      }
    }
    // No payoutUpi: migration 073 took the legacy column off the editable list
    // (payout destinations replaced it), so writing it made the whole update fail.
    // A caller that still sends it has the field ignored, like any other unknown one.
    if (bool(a, "onboarded")) patch.onboarded_at = nowIso(ctx);
    const row = rows(await ctx.db.from("profiles").update(patch).eq("id", ctx.userId).select(PROFILE_OWNER_SELECT), profileRefusal)[0];
    if (!row) throw new OpError("Could not save your profile", "NOT_FOUND");
    return row;
  },

  updateProfileExtras: async (ctx, a) => {
    const patch: Record<string, unknown> = {};
    if (a.username !== undefined) {
      const u = strOrNull(a, "username", 40);
      // Everyone signed in keeps a username (plan 1.18, decision 51): it can be changed, never removed.
      if (!u) throw new OpError(USERNAME_REQUIRED_MESSAGE, "USERNAME_REQUIRED");
      refuseContactInName(u);
      if (u && RESERVED_USERNAMES.has(u.toLowerCase())) throw new OpError("That username is reserved. Pick another.", "DUPLICATE");
      patch.username = u ? u.toLowerCase() : null;
    }
    if (a.bio !== undefined) {
      const bio = strOrNull(a, "bio", 2000);
      refuseContacts(bio, "profile");
      patch.bio = bio;
    }
    if (a.workerBio !== undefined) {
      const workerBio = strOrNull(a, "workerBio", 2000);
      refuseHiddenContacts(workerBio);
      patch.worker_bio = workerBio;
    }
    if (bool(a, "workerOnboarded")) patch.worker_onboarded_at = nowIso(ctx);
    if (a.languages !== undefined) {
      const languages = strings(a, "languages", PROFILE_LIMITS.MAX_LANGUAGES, 40);
      refuseContactsInLabels(languages);
      patch.languages = languages;
    }
    if (a.intent !== undefined) patch.intent = a.intent == null ? null : oneOf(a, "intent", ["post", "earn", "both"]);
    // Why they earn (migration 179), asked in worker onboarding.
    if (a.earnGoal !== undefined) patch.earn_goal = a.earnGoal == null ? null : oneOf(a, "earnGoal", ["business", "gig", "other"]);
    const row = rows(await ctx.db.from("profiles").update(patch).eq("id", ctx.userId).select(PROFILE_OWNER_SELECT), profileRefusal)[0];
    if (!row) throw new OpError("Could not save your profile", "NOT_FOUND");
    return row;
  },

  /**
   * "Has TaskDrop open." Best-effort; never fails the caller. An optional `spot` ({ lat, lng }, already snapped on
   * the device) is also handed to the database, which snaps it again and shows it only to the caller's people
   * (migration 159). Without `spot` this is exactly the old call: one presence update, nothing else.
   */
  touchPresence: async (ctx, a) => {
    const spot = a.spot == null ? null : spotOf(a.spot);
    try {
      await ctx.db.from("profiles").update({ last_seen_at: nowIso(ctx) }).eq("id", ctx.userId);
    } catch {
      /* presence is a nicety */
    }
    if (spot) {
      try {
        await ctx.db.rpc("map_spot_beat", { p_lat: spot.lat, p_lng: spot.lng });
      } catch {
        /* the spot is a nicety too (a database error comes back as a result, not a throw; this covers a thrown one) */
      }
    }
    return null;
  },

  /** Turn "show my spot to my people" on or off (migration 159). Off also deletes the live spot. */
  setMapSharing: rpcOp("map_sharing_set", (a) => {
    if (typeof a.on !== "boolean") throw bad("on");
    const notice = str(a, "notice", 20);
    if (!/^v\d+$/.test(notice)) throw bad("notice");
    return { p_on: a.on, p_notice: notice };
  }),

  /** Choose who may see my spot (migration 160): "people" (default) or "everyone" nearby. Sharing must already be on. */
  setMapAudience: rpcOp("map_audience_set", (a) => {
    const audience = str(a, "audience", 12);
    if (audience !== "people" && audience !== "everyone") throw bad("audience");
    const notice = str(a, "notice", 20);
    if (!/^v\d+$/.test(notice)) throw bad("notice");
    return { p_audience: audience, p_notice: notice };
  }),

  /** Delete the caller's live spot now (ghost mode), without changing the saved choice. */
  clearMapSpot: rpcOp("map_spot_clear"),

  recordBirthDate: rpcOp("record_birth_date", (a) => {
    const v = str(a, "birthDate", 10, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad("birthDate");
    return { p_birth_date: v };
  }),

  /** Did support correct this account's birth date (migration 335)? closeUnused deletes a just-made account when not. */
  useAgeFix: rpcOp("use_age_fix", (a) => ({ p_close_unused: a.closeUnused === true })),
};
