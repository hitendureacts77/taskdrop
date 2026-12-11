import { type Op, str, take, uuid } from "./core.ts";
import { refuseHiddenContacts } from "./writes/shared.ts";
import { ACCOUNT_OPS } from "./writes/account.ts";
import { HIRE_OPS } from "./writes/hire.ts";
import { HUNT_OPS } from "./writes/hunt.ts";
import { PEOPLE_OPS } from "./writes/people.ts";
import { PROFILE_WRITE_OPS } from "./writes/profile.ts";
import { PROMOTION_OPS } from "./writes/promotions.ts";
import { SUPPORT_OPS } from "./writes/support.ts";
import { TASK_CHANGE_OPS } from "./writes/taskChanges.ts";
import { TASK_OPS } from "./writes/tasks.ts";

/**
 * Everything that changes something. The caller's id always comes from their
 * session (ctx.userId), never from a field the app sends.
 *
 * The ops live in writes/, one file per group of writes; the helpers they share are in writes/shared.ts.
 */

export {
  HUNT_DECLINE_REASONS, HUNT_NEEDS, HUNT_WINDOWS, IDEA_KINDS, cleanMilestones, splitPlace, uniqueIsNotAFlag, videoSeconds,
} from "./writes/shared.ts";

export const WRITE_OPS: Record<string, Op> = {
  ...HIRE_OPS,
  ...PROMOTION_OPS,
  ...TASK_OPS,

  /** The crew's shared chat. Row level security admits only the poster and the people hired. */
  sendCrewMessage: async (ctx, a) => {
    const body = str(a, "body", 2000);
    refuseHiddenContacts(body);
    return take(
      await ctx.db.from("crew_messages").insert({ crew_id: uuid(a, "crewId"), sender_id: ctx.userId, body }).select().single(),
    );
  },

  ...TASK_CHANGE_OPS,
  ...HUNT_OPS,
  ...PROFILE_WRITE_OPS,
  ...ACCOUNT_OPS,
  ...PEOPLE_OPS,
  ...SUPPORT_OPS,
};
