import express, { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { prisma } from '../lib/infra.js';
import { readToken, signToken } from '../lib/tracking.js';
import { emitWebhook, inBackground } from '../services/activity.js';
import { alertKnownVisitor } from '../services/notifications.js';

/** Public endpoints: open pixel, click redirect, and the website visitor script. */
const router = Router();
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

router.use((_req, res, next) => {
  // Mail clients and other sites load these files.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

/** Counts the event and tells if it was the first one for this email. */
async function record(emailId: string, kind: 'open' | 'click') {
  const first = kind === 'open' ? 'openedAt' : 'clickedAt';
  const count = kind === 'open' ? 'openCount' : 'clickCount';
  const { count: isFirst } = await prisma.email.updateMany({
    where: { id: emailId, [first]: null },
    data: { [first]: new Date() },
  });
  await prisma.email.updateMany({
    where: { id: emailId },
    data: { [count]: { increment: 1 } },
  });
  if (!isFirst) return;
  const email = await prisma.email.findUnique({
    where: { id: emailId },
    select: { userId: true, campaignId: true, recipient: true },
  });
  if (!email) return;
  const { userId, ...data } = email;
  await emitWebhook(userId, kind === 'open' ? 'email.opened' : 'email.clicked', {
    emailId,
    ...data,
  });
}

/** Proves that a custom tracking host reaches this API. */
router.get('/ping', (_req, res) => {
  res.type('text/plain').send(signToken({ ping: true }));
});

router.get('/o/:token', (req, res) => {
  const token = readToken<{ e?: string }>(String(req.params.token));
  if (token?.e) inBackground(record(token.e, 'open'), 'track.open');
  res.type('gif').send(PIXEL);
});

/** Adds a signed lead token when the link goes to one of the user's own websites. */
async function withLead(emailId: string, target: string): Promise<string> {
  const url = new URL(target);
  const email = await prisma.email.findUnique({
    where: { id: emailId },
    select: { userId: true, campaignLead: { select: { leadId: true } } },
  });
  if (!email?.campaignLead) return target;
  const sites = await prisma.website.findMany({ where: { userId: email.userId } });
  if (!sites.some((site) => matchesDomain(url.hostname, site.domain))) return target;
  url.searchParams.set('ri_lead', signToken({ l: email.campaignLead.leadId }));
  return url.toString();
}

/** The value, or null when a stranger sent something that cannot be read. */
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

const matchesDomain = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

router.get(
  '/c/:token',
  asyncHandler(async (req, res) => {
    const token = readToken<{ e?: string; u?: string }>(String(req.params.token));
    if (!token?.e || !token.u) return res.status(404).send('This link is not valid.');
    inBackground(record(token.e, 'click'), 'track.click');
    res.redirect(302, await withLead(token.e, token.u).catch(() => token.u!));
  }),
);

const script = `(function(){try{
var s=document.currentScript,id=s&&s.getAttribute('data-site');if(!id)return;
var k='ri_vid',v=localStorage.getItem(k);
if(!v){v=(crypto.randomUUID?crypto.randomUUID():String(Math.random()).slice(2)+Date.now());localStorage.setItem(k,v)}
var p=new URLSearchParams(location.search).get('ri_lead');if(p)localStorage.setItem('ri_lead',p);
var last='';function send(){if(location.pathname===last)return;last=location.pathname;
navigator.sendBeacon('${env.API_PUBLIC_URL}/t/v/'+id,JSON.stringify({v:v,p:location.pathname,r:document.referrer,l:localStorage.getItem('ri_lead')||''}))}
send();var h=history.pushState;history.pushState=function(){h.apply(this,arguments);send()};addEventListener('popstate',send);
}catch(e){}})();`;

router.get('/s.js', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/javascript').send(script);
});

const visitSchema = z.object({
  v: z.string().min(8).max(64),
  p: z.string().max(500),
  r: z.string().max(1000).default(''),
  l: z.string().max(500).default(''),
});

router.post(
  '/v/:siteId',
  // sendBeacon posts text, which needs no CORS preflight.
  express.text({ type: '*/*', limit: '4kb' }),
  asyncHandler(async (req, res) => {
    const site = await prisma.website.findUnique({ where: { id: String(req.params.siteId) } });
    const host = attempt(() => new URL(req.get('origin') ?? '').hostname);
    if (!site || !host || !matchesDomain(host, site.domain)) {
      return res.status(204).end();
    }
    const parsed = visitSchema.safeParse(attempt(() => JSON.parse(String(req.body))));
    if (!parsed.success) return res.status(204).end();
    const { v, p, r, l } = parsed.data;
    const leadId = readToken<{ l?: string }>(l)?.l;
    const lead = leadId
      ? await prisma.lead.findFirst({ where: { id: leadId, userId: site.userId } })
      : null;
    await prisma.visit.create({
      data: { websiteId: site.id, visitorId: v, path: p, referrer: r, leadId: lead?.id },
    });
    if (lead && site.slackAlerts) {
      inBackground(
        alertKnownVisitor({
          userId: site.userId,
          siteId: site.id,
          domain: site.domain,
          path: p,
          lead,
        }),
        'visitor_alert',
      );
    }
    res.status(204).end();
  }),
);

export default router;
