import type { SnippetRef } from '../schemas/entity.js';
import type { Diagnostic } from '../types/common.js';
import { hashSnippetContent, type HashFn, sha256Hex } from './hash.js';

export type DriftStatus = 'ok' | 'drifted' | 'missing';

export interface DriftReport {
  path: string;
  status: DriftStatus;
  expectedHash: string;
  actualHash?: string;
  recipeId?: string;
  diagnostic?: Diagnostic;
}

export function verifySnippet(
  ref: SnippetRef,
  actualContent: string | null | undefined,
  options?: { recipeId?: string; hashFn?: HashFn },
): DriftReport {
  const expectedHash = ref.expectedHash.toLowerCase();
  const recipeId = options?.recipeId;
  const hashFn = options?.hashFn ?? sha256Hex;

  if (actualContent === null || actualContent === undefined) {
    const diagnostic: Diagnostic = {
      code: 'SNIPPET_MISSING',
      severity: 'error',
      message: `Linked snippet "${ref.path}" is missing.`,
      path: 'snippetRef.path',
      relatedRef: ref.path,
    };
    if (recipeId !== undefined) diagnostic.recipeId = recipeId;
    const report: DriftReport = {
      path: ref.path,
      status: 'missing',
      expectedHash,
      diagnostic,
    };
    if (recipeId !== undefined) report.recipeId = recipeId;
    return report;
  }

  const actualHash = hashSnippetContent(actualContent, hashFn).toLowerCase();
  if (actualHash === expectedHash) {
    const report: DriftReport = {
      path: ref.path,
      status: 'ok',
      expectedHash,
      actualHash,
    };
    if (recipeId !== undefined) report.recipeId = recipeId;
    return report;
  }

  const diagnostic: Diagnostic = {
    code: 'SNIPPET_DRIFTED',
    severity: 'warning',
    message: `Snippet "${ref.path}" hash mismatch: expected ${expectedHash.slice(0, 12)}…, got ${actualHash.slice(0, 12)}….`,
    path: 'snippetRef.expectedHash',
    relatedRef: ref.path,
  };
  if (recipeId !== undefined) diagnostic.recipeId = recipeId;
  const report: DriftReport = {
    path: ref.path,
    status: 'drifted',
    expectedHash,
    actualHash,
    diagnostic,
  };
  if (recipeId !== undefined) report.recipeId = recipeId;
  return report;
}
