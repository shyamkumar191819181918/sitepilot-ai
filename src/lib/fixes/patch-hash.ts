import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';
import type { FixSourceAvailability, MvpFixProposalType } from '@/types/domain';

export interface CanonicalPatchHashInput {
  findingId: string;
  ruleId: string;
  proposalType: MvpFixProposalType;
  sourceAvailability: FixSourceAvailability;
  isIllustrative: boolean;
  title: string;
  summary: string;
  rationale: string;
  actionSteps: string[];
  targetSelector: string | null;
  originalSnippet: string | null;
  patchContent: string | null;
  language: string | null;
  assumptions: string[];
  limitations: string[];
  documentationLinks: string[];
}

/**
 * Normalizes CRLF/CR line endings to LF only.
 * Preserves leading/trailing indentation and strictly distinguishes `null`
 * from an empty string `""` so materially different snippets never collide.
 */
function normalizeNullableLineEndings(value: string | null): string | null {
  if (value === null) return null;
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function normalizeText(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Computes a deterministic, canonical SHA-256 hash binding the COMPLETE
 * reviewable proposal content and source provenance metadata.
 *
 * Uses strict key ordering in the serialized JSON payload (schema v2) so
 * equivalent proposal versions across OS line endings always produce the exact
 * same `sha256:<64 hex>` digest, while any change to title, summary,
 * rationale, steps, indentation, null vs "", language, assumptions,
 * limitations, documentation links, selector, original snippet, or proposed
 * code changes the digest.
 */
export function computeCanonicalPatchHash(input: CanonicalPatchHashInput): string {
  const canonicalPayload = {
    v: 2,
    findingId: input.findingId,
    ruleId: input.ruleId,
    proposalType: input.proposalType,
    sourceAvailability: input.sourceAvailability,
    isIllustrative: Boolean(input.isIllustrative),
    title: normalizeText(input.title),
    summary: normalizeText(input.summary),
    rationale: normalizeText(input.rationale),
    actionSteps: input.actionSteps.map(normalizeText),
    targetSelector: normalizeNullableLineEndings(input.targetSelector),
    originalSnippet: normalizeNullableLineEndings(input.originalSnippet),
    patchContent: normalizeNullableLineEndings(input.patchContent),
    language: normalizeNullableLineEndings(input.language),
    assumptions: input.assumptions.map(normalizeText),
    limitations: input.limitations.map(normalizeText),
    documentationLinks: input.documentationLinks.map(normalizeText),
  };

  const digest = createHash('sha256')
    .update(JSON.stringify(canonicalPayload), 'utf8')
    .digest('hex');

  return `sha256:${digest}`;
}

/**
 * Constant-time comparison for exact canonical SHA-256 patch hash verification.
 */
export function verifyPatchHash(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}
