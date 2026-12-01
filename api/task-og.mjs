// Vercel route for /task/:id (see vercel.json). The words are built in ./_taskOg.mjs.
import { handle } from './_taskOg.mjs';

export default async function handler(req, res) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const id = String(req.query?.id ?? '');
  const out = await handle({ id, host, proto }, process.env);
  res.statusCode = out.status;
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.end(out.body);
}
