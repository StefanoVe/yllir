// POST /api/presence (a window is open) and POST /api/presence/bye (a window was closed).
// The closing beacon cannot read the answer, so /bye always answers 204. Owner: server skeleton.
import express, { type Router } from 'express';
import type { Ctx } from '../context.js';
import type { MainClaim } from '../presence.js';

const MAX_WINDOW_ID = 64;
const CLAIMS: readonly MainClaim[] = ['auto', 'take', 'none'];

/** The parsed body object, or null when it is not an object. Accepts a JSON string too. */
function bodyOf(body: unknown): Record<string, unknown> | null {
  let value: unknown = body;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null) return null;
  return value as Record<string, unknown>;
}

/** The window id of a body, or null when it is missing or not a valid id. */
function windowIdOf(body: unknown): string | null {
  const id = bodyOf(body)?.windowId;
  if (typeof id !== 'string' || id.length < 1 || id.length > MAX_WINDOW_ID) return null;
  return id;
}

/** The main claim of a beat: missing = 'auto'; null when it is not one of the claims. */
function claimOf(body: unknown): MainClaim | null {
  const claim = bodyOf(body)?.claim;
  if (claim === undefined) return 'auto';
  return CLAIMS.find((known) => known === claim) ?? null;
}

export function registerPresenceRoutes(app: Router, ctx: Ctx): void {
  ctx.presence.onMainChange((mainId) => ctx.bus.publish('window', { mainId }));

  app.post('/presence', (req, res) => {
    const id = windowIdOf(req.body);
    if (id === null) {
      res.status(400).json({ error: 'A window id is needed.' });
      return;
    }
    const claim = claimOf(req.body);
    if (claim === null) {
      res.status(400).json({ error: 'The claim must be auto, take or none.' });
      return;
    }
    res.status(200).json({ mainId: ctx.presence.claim(id, claim) });
  });

  // A beacon sends its body as text/plain (or application/json); the text parser runs on this route only.
  app.post('/presence/bye', express.text({ type: 'text/plain', limit: '1kb' }), (req, res) => {
    const id = windowIdOf(req.body);
    if (id !== null) ctx.presence.bye(id);
    res.status(204).end();
  });
}
