export interface ScanSessionTiming {
  startedAt: number;
  initialCount: number;
  pausedMs: number;
  pausedAt?: number;
}

export function updateScanPause(
  session: ScanSessionTiming,
  paused: boolean,
  now: number,
): ScanSessionTiming {
  if (paused) {
    return session.pausedAt === undefined ? { ...session, pausedAt: now } : session;
  }
  if (session.pausedAt === undefined) return session;

  const { pausedAt, ...activeSession } = session;
  return { ...activeSession, pausedMs: session.pausedMs + Math.max(0, now - pausedAt) };
}

export function estimateRemainingSeconds(
  session: ScanSessionTiming,
  photosDone: number,
  photosRemaining: number,
  now: number,
): number | undefined {
  const photosProcessed = Math.max(0, photosDone - session.initialCount);
  if (photosProcessed === 0 || photosRemaining <= 0) return undefined;

  const ongoingPause = session.pausedAt === undefined ? 0 : Math.max(0, now - session.pausedAt);
  const activeMilliseconds = Math.max(0, now - session.startedAt - session.pausedMs - ongoingPause);
  return (activeMilliseconds / photosProcessed / 1000) * photosRemaining;
}