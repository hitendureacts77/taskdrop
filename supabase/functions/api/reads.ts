import type { Op } from "./core.ts";
import { COMMUNITY_OPS } from "./reads/community.ts";
import { DISCOVER_OPS } from "./reads/discover.ts";
import { INBOX_OPS } from "./reads/inbox.ts";
import { MONEY_OPS } from "./reads/money.ts";
import { PROFILE_OPS } from "./reads/profile.ts";
import { SAVED_OPS } from "./reads/saved.ts";
import { SOCIAL_OPS } from "./reads/social.ts";
import { STATS_OPS } from "./reads/stats.ts";
import { TASK_LIST_OPS } from "./reads/taskLists.ts";
import { TASK_SEARCH_OPS } from "./reads/taskSearch.ts";

/**
 * Everything the app reads. "My" queries always say whose rows they mean, using
 * the caller's id from their session: an admin's policies match every row, so
 * a query that leaned on row level security alone would silently turn into
 * "everybody's rows" for a staff account.
 *
 * The ops live in reads/, one file per group of reads; the helpers they share are in reads/shared.ts.
 */

export {
  catalogArgs, catalogCall, catalogContactRefusal, catalogKind, catalogRefusal, catalogRefusalMessage, inReach, nearArgOf, nearBox, nearFetch,
  newestFirst, orderRanked, readFees, remoteOpenTasks, searchHintOps, soonestDue,
} from "./reads/shared.ts";
export type { Near, NearBox, RowsFor } from "./reads/shared.ts";

export const READ_OPS: Record<string, Op> = {
  ...TASK_LIST_OPS,
  ...TASK_SEARCH_OPS,
  ...DISCOVER_OPS,
  ...SAVED_OPS,
  ...PROFILE_OPS,
  ...SOCIAL_OPS,
  ...MONEY_OPS,
  ...STATS_OPS,
  ...INBOX_OPS,
  ...COMMUNITY_OPS,
};
