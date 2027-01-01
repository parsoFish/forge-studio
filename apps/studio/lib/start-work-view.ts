/**
 * Start development's ONE eligibility rule: planned and either pending + ready
 * or at the Kickoff gate. `awaiting-kickoff` is the bridge's served word
 * (bead forge-mfv5.1.25) — read, never recomputed here. A WI-less initiative
 * is never eligible.
 */

import type { RoadmapInitiative } from './bridge-client';

export function isStartEligible(i: { status: RoadmapInitiative['status']; ready: boolean; workItems?: unknown[] }): boolean {
  return i.workItems !== undefined && i.ready && (i.status === 'pending' || i.status === 'awaiting-kickoff');
}
