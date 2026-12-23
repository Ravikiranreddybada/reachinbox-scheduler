import { redis } from '../lib/infra.js';
import { keys } from '../lib/keys.js';

const MIN_VALID_MS = 60_000;

/**
 * One cursor per campaign and account. Each email takes the next free slot once.
 * A slot at or after the window's end does not move the cursor, or a long queue
 * would push it days ahead. Returns 0 to send now, or the time to wait for.
 */
const TAKE_SLOT = `
local now, gap, closes, tolerance, valid = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local held = tonumber(redis.call('GET', KEYS[2]) or '-1')
if held >= 0 and now + tolerance >= held and now - held < valid then return 0 end
if held > now then return held end
local cursor = tonumber(redis.call('GET', KEYS[1]) or '0')
if cursor > now + tolerance and cursor >= closes then return cursor end
local slot = math.max(cursor, now)
redis.call('SET', KEYS[1], slot + gap, 'PX', math.max(slot + gap - now, 0) + gap + 1000)
redis.call('SET', KEYS[2], slot, 'PX', math.max(slot - now, 0) + valid)
if slot <= now + tolerance then return 0 end
return slot`;

export async function takeCampaignSlot(
  email: { id: string; userId: string; campaignId: string; senderId: string },
  gapMs: number,
  closesAt: number,
  now: number,
): Promise<number> {
  if (gapMs <= 0) return 0;
  const slot = await redis.eval(
    TAKE_SLOT,
    2,
    keys.campaignGap(email.userId, email.campaignId, email.senderId),
    keys.campaignGapSlot(email.userId, email.id),
    Math.floor(now),
    Math.floor(gapMs),
    Math.floor(closesAt),
    // Timers fire a little early or late, and that must not cost a whole gap.
    Math.min(30_000, Math.floor(gapMs / 10)),
    Math.max(MIN_VALID_MS, Math.floor(gapMs)),
  );
  return Number(slot);
}

/** A resumed campaign starts to pace from now. */
export async function resetCampaignSlots(
  userId: string,
  campaignId: string,
  senderIds: string[],
): Promise<void> {
  if (!senderIds.length) return;
  await redis.del(...senderIds.map((id) => keys.campaignGap(userId, campaignId, id)));
}
