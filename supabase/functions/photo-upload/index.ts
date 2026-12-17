import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { configFrom, type Fetch } from "../_shared/imagekit.ts";
import { guarded } from "../_shared/monitoring.ts";
import { secret } from "../_shared/secrets.ts";
import { receivePhoto } from "./receive.ts";

/**
 * Where the app sends a picture: POST /functions/v1/photo-upload/<place>?e=<expiry>&s=<signature>, the address the
 * api's createUpload gave it. The address is the permission (uploadPlace in _shared/imagekit.ts checks it before
 * anything is read), so there is no session to check: installed versions post the form without one.
 */

/** A picture on its way to ImageKit may take a while; the person is told it failed after this. */
const STORE_MS = 60_000;
const toImageKit: Fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(STORE_MS) });

Deno.serve(guarded("photo-upload", async (req) => await receivePhoto(req, await configFrom(secret), toImageKit, Date.now())));
