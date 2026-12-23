/** A failing feed keeps its last answer this long before those positions stop counting as "now". */
export const LIVE_GRACE_MS = 2 * 60_000;

/** True once the feed is failing and its last good answer (ms, 0 = never) is older than the grace period. */
export const isFeedLost = (failing: boolean, lastAnswerMs: number, nowMs: number): boolean => failing && nowMs - lastAnswerMs > LIVE_GRACE_MS;
