import type { DocumentClause } from "../g2p/segmenter";
import type { ExecutionTier } from "./probe";

export interface SchedulerState {
  clauses: DocumentClause[];
  currentClauseIndex: number;
  cachedClauseIds: Set<number>;
  generationId: number;
  emaRtf: number | null;
  requiresPrebuffer: boolean;
}

/**
 * Pure priority scheduler governing:
 * - Streaming lookahead synthesis from the current listening cursor
 * - Immediate paragraph-jump reprioritization (cancels skipped lookahead)
 * - Clause-ID-indexed OPFS invalidation on text, voice, speed, or language change
 * - On-demand backfill ordering for complete WAV export after paragraph jumps
 * - Sub-realtime CPU RTF tracking for smooth pre-buffering without underruns
 */
export class ClausePriorityScheduler {
  private clauses: DocumentClause[] = [];
  private cursorIndex = 0;
  private queuedAhead: number[] = [];
  private cachedIds = new Set<number>();
  private generationId = 0;
  private emaRtf: number | null = null;
  private readonly lookahead: number;
  private readonly tier: ExecutionTier;

  constructor(tier: ExecutionTier, lookahead = 4) {
    this.tier = tier;
    this.lookahead = Math.max(1, lookahead);
  }

  setDocument(clauses: DocumentClause[]): number {
    this.clauses = clauses;
    this.cursorIndex = 0;
    this.cachedIds.clear();
    this.generationId++;
    this.rebuildQueueFrom(0);
    return this.generationId;
  }

  invalidateRecording(preserveCursor = true): number {
    this.cachedIds.clear();
    this.generationId++;
    const start = preserveCursor ? Math.min(this.cursorIndex, Math.max(0, this.clauses.length - 1)) : 0;
    this.cursorIndex = start;
    this.rebuildQueueFrom(start);
    return this.generationId;
  }

  /**
   * Jumps immediately to the first clause of `paragraphIndex`, canceling any
   * pending lookahead for skipped paragraphs while keeping already-cached
   * clause IDs intact for future reuse or WAV export.
   */
  jumpToParagraph(paragraphIndex: number): { clauseIndex: number; generationId: number } {
    const idx = this.clauses.findIndex((c) => c.paragraphIndex === paragraphIndex);
    const targetIdx = idx >= 0 ? idx : 0;
    this.cursorIndex = targetIdx;
    this.generationId++;
    this.rebuildQueueFrom(targetIdx);
    return { clauseIndex: targetIdx, generationId: this.generationId };
  }

  jumpToClauseIndex(clauseIndex: number): { clauseIndex: number; generationId: number } {
    const clamped = Math.max(0, Math.min(Math.max(0, this.clauses.length - 1), clauseIndex));
    this.cursorIndex = clamped;
    this.generationId++;
    this.rebuildQueueFrom(clamped);
    return { clauseIndex: clamped, generationId: this.generationId };
  }

  private rebuildQueueFrom(startIdx: number): void {
    this.queuedAhead = [];
    for (let i = startIdx; i < this.clauses.length; i++) {
      this.queuedAhead.push(i);
    }
  }

  nextClauseToSynthesize(): DocumentClause | null {
    while (this.queuedAhead.length > 0) {
      const idx = this.queuedAhead.shift()!;
      const clause = this.clauses[idx];
      if (!clause) continue;
      return clause;
    }
    return null;
  }

  peekLookaheadBudget(activePlaybackIndex: number): boolean {
    const pendingFront = this.queuedAhead[0];
    if (pendingFront === undefined) return false;
    return pendingFront <= activePlaybackIndex + this.lookahead;
  }

  markCached(clauseId: number): void {
    this.cachedIds.add(clauseId);
  }

  /**
   * Returns all clause IDs missing from the active recording in strict document
   * order so Download Audio backfills skipped and remaining paragraphs cleanly.
   */
  missingClausesForFullExport(): DocumentClause[] {
    return this.clauses.filter((c) => !this.cachedIds.has(c.clauseId));
  }

  recordTiming(audioSeconds: number, computeMs: number): { rtf: number; needsPrebuffer: boolean } {
    const computeSec = Math.max(0.001, computeMs / 1000);
    const rtf = audioSeconds / computeSec;
    this.emaRtf = this.emaRtf === null ? rtf : this.emaRtf * 0.65 + rtf * 0.35;
    const needsPrebuffer = this.tier === "wasm-simd" && this.emaRtf < 1.0;
    return { rtf: this.emaRtf, needsPrebuffer };
  }

  getSnapshot(): SchedulerState {
    return {
      clauses: this.clauses,
      currentClauseIndex: this.cursorIndex,
      cachedClauseIds: new Set(this.cachedIds),
      generationId: this.generationId,
      emaRtf: this.emaRtf,
      requiresPrebuffer: this.tier === "wasm-simd" && this.emaRtf !== null && this.emaRtf < 1.0,
    };
  }
}
