// Vercel entry point: every /api/* request runs the same handler as `npm start`.
// Static pages are served by Vercel from public/ (see vercel.json).
import { createHandler } from '../server.mjs';

const ready = createHandler();

export default async function handler(req, res) {
  const handle = await ready;
  return handle(req, res);
}
