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

export class ClausePriorityScheduler {
  private clauses: DocumentClause[] = [];
  private cursorIndex = 0;
  private queuedAhead: number[] = [];
  private queueHead = 0;
  private cachedIds = new Set<number>();
  private generationId = 0;
  private emaRtf: number | null = null;
  private readonly tier: ExecutionTier;

  constructor(tier: ExecutionTier, _lookahead = 4) {
    this.tier = tier;
  }

  setDocument(clauses: DocumentClause[]): number {
    this.clauses = clauses;
    this.cursorIndex = 0;
    this.cachedIds.clear();
    this.generationId++;
    this.rebuildQueueFrom(0);
    return this.generationId;
  }

  invalidateRecording(preserveCursor = true, startClauseIndex?: number): number {
    this.cachedIds.clear();
    this.emaRtf = null;
    this.generationId++;
    const requested = startClauseIndex !== undefined ? startClauseIndex : this.cursorIndex;
    const start = preserveCursor
      ? Math.max(0, Math.min(requested, Math.max(0, this.clauses.length - 1)))
      : 0;
    this.cursorIndex = start;
    this.rebuildQueueFrom(start);
    return this.generationId;
  }

  jumpToParagraph(paragraphIndex: number): { clauseIndex: number; generationId: number } {
    const idx = this.clauses.findIndex((c) => c.paragraphIndex === paragraphIndex);
    return this.jumpToClauseIndex(idx >= 0 ? idx : 0);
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
    this.queueHead = 0;
    for (let i = startIdx; i < this.clauses.length; i++) {
      this.queuedAhead.push(i);
    }
  }

  nextClauseToSynthesize(): DocumentClause | null {
    while (this.queueHead < this.queuedAhead.length) {
      const idx = this.queuedAhead[this.queueHead++];
      const clause = this.clauses[idx];
      if (!clause) continue;
      return clause;
    }
    return null;
  }

  advanceQueuePast(count: number): void {
    this.queueHead = Math.min(this.queuedAhead.length, Math.max(this.queueHead, count));
  }

  markCached(clauseId: number): void {
    this.cachedIds.add(clauseId);
  }

  getCachedClauseIds(): number[] {
    return Array.from(this.cachedIds);
  }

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
