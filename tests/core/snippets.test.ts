import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashSnippetContent, sha256Hex, verifySnippet } from '@compfirst/core';

describe('snippet hashing & drift checks', () => {
  it('matches node:crypto SHA-256 across empty and multi-line strings', () => {
    for (const sample of ['', 'abc', 'export class Hero {}\n']) {
      const nodeDigest = createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(sha256Hex(sample)).toBe(nodeDigest);
    }
  });

  it('normalizes CRLF/CR to LF so Windows line endings do not trigger drift', () => {
    const lf = 'line1\nline2\nline3\n';
    const crlf = 'line1\r\nline2\r\nline3\r\n';
    const cr = 'line1\rline2\rline3\r';

    expect(hashSnippetContent(crlf)).toBe(hashSnippetContent(lf));
    expect(hashSnippetContent(cr)).toBe(hashSnippetContent(lf));
  });

  it('passes when unchanged, warns on drift, and errors when missing', () => {
    const original = 'export class PlayerController {\n  speed = 160;\n}\n';
    const expectedHash = hashSnippetContent(original);
    const ref = {
      path: 'snippets/player_controller.snippet.ts',
      className: 'PlayerController',
      expectedHash,
    };

    const ok = verifySnippet(ref, original, { recipeId: 'entity:player' });
    expect(ok.status).toBe('ok');
    expect(ok.diagnostic).toBeUndefined();

    const edited = 'export class PlayerController {\n  speed = 240;\n}\n';
    const drifted = verifySnippet(ref, edited, { recipeId: 'entity:player' });
    expect(drifted.status).toBe('drifted');
    expect(drifted.expectedHash).toBe(expectedHash);
    expect(drifted.actualHash).toBe(hashSnippetContent(edited));
    expect(drifted.diagnostic?.code).toBe('SNIPPET_DRIFTED');
    expect(drifted.diagnostic?.severity).toBe('warning');

    const missing = verifySnippet(ref, null, { recipeId: 'entity:player' });
    expect(missing.status).toBe('missing');
    expect(missing.diagnostic?.code).toBe('SNIPPET_MISSING');
    expect(missing.diagnostic?.severity).toBe('error');
  });
});
