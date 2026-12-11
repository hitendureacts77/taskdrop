import { type Op, bad, coordOrNull, oneOf, rpcOp, strOrNull, take, uuid } from "../core.ts";
import { HUNT_NEEDS, HUNT_DECLINE_REASONS, huntPhoto } from "./shared.ts";

/** City hunt. */
export const HUNT_OPS: Record<string, Op> = {
  // ---- City Hunt (migration 158): every rule and every rupee is decided in SQL ----
  /** "I'm looking": counted on the Hunt's card and page. */
  huntLook: rpcOp("hunt_look", (a) => ({ p_task: uuid(a, "taskId") })),
  /** A find: a photo taken now, the place's name, where the finder stands, a price, a short note. */
  huntSendFind: async (ctx, a) => {
    const taskId = uuid(a, "taskId");
    const photo = await huntPhoto(ctx, a);
    const lat = coordOrNull(a, "lat", 90);
    const lng = coordOrNull(a, "lng", 180);
    if ((lat === null) !== (lng === null)) throw bad("lat");
    return take(await ctx.db.rpc("hunt_send_find", {
      p_task: taskId,
      p_photo_path: photo,
      p_place_name: strOrNull(a, "placeName", 120),
      p_lat: lat,
      p_lng: lng,
      p_price_note: strOrNull(a, "priceNote", 60),
      p_note: strOrNull(a, "note", 300),
    }));
  },
  /**
   * "This is it": hires the finder at the reward; the customer pays next, and the payment opens the find (337).
   */
  huntAcceptFind: rpcOp("hunt_accept_find", (a) => ({ p_find: uuid(a, "findId") })),
  huntDeclineFind: rpcOp("hunt_decline_find", (a) => ({
    p_find: uuid(a, "findId"),
    p_reason: oneOf(a, "reason", HUNT_DECLINE_REASONS),
  })),
  huntAskPart: rpcOp("hunt_ask_part", (a) => ({ p_find: uuid(a, "findId"), p_part: oneOf(a, "part", HUNT_NEEDS) })),
};
