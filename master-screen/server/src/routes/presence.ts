// POST /api/presence (a window is open) and POST /api/presence/bye (a window was closed).
// The closing beacon cannot read the answer, so /bye always answers 204. Owner: server skeleton.
import express, { type Router } from 'express';
import type { Ctx } from '../context.js';

const MAX_WINDOW_ID = 64;

/** The window id of a body, or null when it is missing or not a valid id. Accepts a JSON string too. */
function windowIdOf(body: unknown): string | null {
  let value: unknown = body;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null) return null;
  const id = (value as { windowId?: unknown }).windowId;
  if (typeof id !== 'string' || id.length < 1 || id.length > MAX_WINDOW_ID) return null;
  return id;
}

export function registerPresenceRoutes(app: Router, ctx: Ctx): void {
  app.post('/presence', (req, res) => {
    const id = windowIdOf(req.body);
    if (id === null) {
      res.status(400).json({ error: 'A window id is needed.' });
      return;
    }
    ctx.presence.beat(id);
    res.status(204).end();
  });

  // A beacon sends its body as text/plain (or application/json); the text parser runs on this route only.
  app.post('/presence/bye', express.text({ type: 'text/plain', limit: '1kb' }), (req, res) => {
    const id = windowIdOf(req.body);
    if (id !== null) ctx.presence.bye(id);
    res.status(204).end();
  });
}
