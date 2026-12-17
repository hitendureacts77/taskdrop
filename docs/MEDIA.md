# Pictures and files: ImageKit

Phase 6 of [UPGRADE_PLAN.md](UPGRADE_PLAN.md). **Pictures** are stored in ImageKit and shown through its CDN, at
the size each screen needs. **Videos and documents** stay in Supabase Storage. Every file, in either place, has
a row in the `media` table.

## How a picture travels

```
app            api (Edge Function)                         ImageKit              Postgres
 |  createUpload {purpose, kind:image, mime}                                          |
 |------------------>|  media_begin  ---------------------------------------------->  | pending row
 |<------------------|  address of photo-upload, signed for this one place (5 min)     |
 |  POST the file --> photo-upload (checks the address, stores it) ----->| stored (private)
 |  attachMedia {id, fileId}                                                          |
 |------------------>|  GET file details ---------------------------->|              |
 |                   |  same path? private? a picture? under 15 MB?                   |
 |                   |  media_attach  ----------------------------------------------> | attached
 |<------------------|  { ref: "media:<id>" }                                         |
 |  save the ref on the task / profile / proof / chat message (the server checks it is yours)
 |  signMedia {paths:[ref], size:"card"}                                              |
 |------------------>|  media_resolve (may this person open it?) ------------------> |
 |<------------------|  signed CDN URL, valid 1 to 2 hours
```

* The **private key never leaves the server.** The app receives an address of the `photo-upload` function that is good
  for one picture at one place for five minutes. That function stores the picture in ImageKit with the server's key and
  never over a file that is already there. Nothing ImageKit itself would accept is given to the app.
* The server chooses the folder and file name: `/<env>/u/<user id>/<media id>.<ext>`. The app cannot choose where a
  file goes, and `attachMedia` refuses any file that is not at exactly that path.
* Every picture is uploaded **private**, so ImageKit refuses an unsigned URL whatever the account settings say.
* A signed URL is rounded to the clock hour: everyone who asks within the same hour gets the same URL, so the app
  and the browser can keep the picture (expo-image caches it under the URL without its signature).
* Sizes: `thumb` 200, `card` 640, `full` 1600 pixels (fitted inside the box, never enlarged, automatic format).
  An older app sends no size and gets `full`.

## What a `media:<id>` may be used for

`createTask` (`media.path`), `updateProfile` (`avatarUrl`), `submitProof` (a file's `path`) and `sendMessage`
(`::media::media:<id>`) accept a reference only if it is the caller's own, finished upload, made for that purpose.
Anyone may open a reference that is attached to something they may see (an open task, their own work, a
profile photo, a chat they are in); `private.can_read_task_media` decides, and the answer is the same one the old
storage paths always got.

## Life of a file (`media.status`)

| Status | Meaning | Becomes |
|---|---|---|
| `pending` | upload address issued, file may not exist yet | `attached`, or `deleted` after 24 hours |
| `attached` | ImageKit confirmed the file | `hidden` (moderation) or `deleted` |
| `hidden` | nobody but an admin can open it | `attached` again, or `deleted` |
| `deleted` | to be removed from ImageKit | `purged_at` is set when it is gone |

The Inngest function **`media-purge`** (every 10 minutes) expires unfinished uploads and removes deleted pictures
from ImageKit in batches, with retries. **`account-files`** also marks a deleted account's pictures deleted, except
those a kept record still needs (the same rule as for storage files). Takedowns keep their meaning: a notice
detaches the file from the task or profile and the file stays, readable only by its owner and admins.

Videos and documents are recorded as `provider = 'supabase'`, `attached` from the start, and are still referred to by
their storage path.

## Setting it up (you)

1. **Rotate the private key.** If it was ever pasted into a chat, an issue or a commit, treat it as exposed:
   ImageKit dashboard, Developer options, API keys, create a new private key, delete the old one.
2. In the ImageKit dashboard: under Settings, Images, set "Restrict unsigned image URLs" to *Restrict all requests*
   (belt and braces; the files are private already). Check the account's maximum upload size is at least 15 MB.
3. Set the secrets (names only here; put the values in your own terminal):

   ```bash
   supabase secrets set IMAGEKIT_PUBLIC_KEY=... IMAGEKIT_PRIVATE_KEY=... IMAGEKIT_URL_ENDPOINT=https://ik.imagekit.io/<your id> IMAGEKIT_ENV=local
   ```

   `IMAGEKIT_ENV` is the top folder: `local`, `beta`, later `prod`. Never put these in `secrets.ts` (that file is for test
   keys only) or in an `EXPO_PUBLIC_` variable.
4. Apply migration `109_media_registry.sql` (applied on the hosted test project 2026-10-19 as version 20261019042823), then deploy the `api` and `inngest` functions, then run the Inngest sync.
   Apply the migration **first**: the new functions call `media_begin` and `media_resolve`.
5. Try it: post a task with a photo, open it from a second account, change the profile photo, send a chat photo.

Until step 3 is done nothing changes for anyone: without the keys, `createUpload` falls back to Supabase Storage
exactly as before, and `media-purge` waits. Old app builds keep uploading to Supabase and keep working.

## Limits, on purpose

* Pictures pass through `photo-upload` on their way to ImageKit (17 Dec), because ImageKit's own client signature covers
  a token and an expiry, not a folder or file name. The app posts the same form as before to the address `createUpload`
  gives it, so installed versions need no update. The weekly Inngest job `stray-imagekit-files` removes
  files in this deployment's folder (`/<IMAGEKIT_ENV>/`) that have no `media` row and are over two days old, at most
  200 a run. Files uploaded to other folders are not touched (they may belong to another deployment or to the owner);
  also set the ImageKit account's own upload rules (allowed types, size, private by default).
* Pictures go to ImageKit only in production (H38): there, `createUpload` refuses to send a picture to Supabase
  Storage, because ImageKit removes a picture's location data when it serves it and the bucket does not. Staging keeps
  the fallback. Since 27 Nov (H38 closed) the app removes a video's location before upload: `lib/videoMeta.ts`
  turns every `udta` and `meta` box of an MP4, MOV or 3GP into a zeroed `free` box of the same size (no re-encode,
  chunk offsets unchanged, the video plays as before), and refuses a video it cannot read rather than upload it with
  its location. WebM carries no location box and is sent as is. Documents are still served as uploaded.
* The `task-media` bucket takes a new file only when `createUpload` registered it first (migration 416), so the daily
  count and size limits of `media_begin` hold for every upload. A stored file in use cannot be replaced.
* A person can hold at most 100 unfinished uploads; uploads and attaches share the 20-a-minute upload limit.
* The server accepts JPEG, PNG, WebP, HEIC and HEIF, up to 15 MB. SVG is refused.

## Web security headers (CSP)

The user app has no `vercel.json` yet (Phase 3 item "`vercel.json`: SPA rewrites and security headers"). When its Content-Security-Policy
is written it must allow pictures and uploads:

```
img-src     'self' data: blob: https://ik.imagekit.io
connect-src 'self' https://*.supabase.co   (pictures are posted to the photo-upload function)
```

## Still to check by hand

* iPhone: camera and library uploads, including a HEIC photo (the picker usually re-encodes to JPEG; confirm).
* Android: camera and gallery uploads; images load quickly on mobile data.
* Web: the file picker upload. **Drag and drop is not built.** Long lists still use a plain scroll view, not a virtualised
  list: both are follow-ups.
