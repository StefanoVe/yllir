// GET /api/events (SSE). Owner: core engineer. Replays missed events from Last-Event-ID
// (header, or ?lastEventId= as fallback) and sends a `hello` frame to this client only.
// The hello frame carries the running screen version and the campaign slug, so an open page
// can notice that the server was replaced.
import type { Router } from 'express';
import type { HelloEvent } from '../../../shared/src/types.js';
import { readCampaignSummary, readScreenVersion } from '../campaign.js';
import type { Ctx } from '../context.js';

export function registerEventsRoutes(app: Router, ctx: Ctx): void {
  // Computed once per registration, on the first request.
  let identity: Promise<{ screenVersion: string; campaignSlug: string }> | null = null;
  const loadIdentity = (): Promise<{ screenVersion: string; campaignSlug: string }> => {
    if (!identity) {
      identity = (async () => {
        const [screenVersion, summary] = await Promise.all([readScreenVersion(), readCampaignSummary(ctx)]);
        return { screenVersion, campaignSlug: summary.campaign.slug };
      })();
    }
    return identity;
  };

  app.get('/events', (req, res) => {
    const header = req.headers['last-event-id'];
    const query = req.query.lastEventId;
    const lastEventId =
      typeof header === 'string' ? header : typeof query === 'string' ? query : undefined;
    ctx.bus.subscribe(res, lastEventId);
    void (async () => {
      let identityValue: { screenVersion: string; campaignSlug: string };
      try {
        identityValue = await loadIdentity();
      } catch {
        identityValue = { screenVersion: 'unknown', campaignSlug: '' };
      }
      if (res.writableEnded || res.destroyed) return;
      const hello: HelloEvent = {
        serverTime: new Date().toISOString(),
        screenVersion: identityValue.screenVersion,
        campaignSlug: identityValue.campaignSlug,
      };
      res.write(`event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
    })();
  });
}
