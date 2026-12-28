import { createHash } from 'crypto';
import { generatePkce, generateState } from './pkce';

describe('pkce', () => {
  describe('generatePkce', () => {
    it('returns a base64url verifier and a S256 challenge derived from it', () => {
      const { verifier, challenge } = generatePkce();
      // base64url alphabet: A-Z a-z 0-9 - _
      expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
      const expected = createHash('sha256').update(verifier).digest('base64url');
      expect(challenge).toBe(expected);
    });

    it('verifier is exactly 43 base64url chars (no padding) — 32 bytes of entropy', () => {
      // 32 bytes encoded as base64url = ceil(32 * 4 / 3) = 43 chars (no '=' padding).
      // This pins the entropy floor at 256 bits and rejects any future
      // `randomBytes(n)` change where n < 32.
      const { verifier } = generatePkce();
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(verifier).not.toContain('=');
    });

    it('verifiers are unique across many invocations (entropy smoke test)', () => {
      // Hardcoded sample size: with 256 bits of entropy a collision is astronomically
      // unlikely; this still catches a regression where someone wires up a stub.
      const sampleSize = 64;
      const seen = new Set<string>();
      for (let i = 0; i < sampleSize; i += 1) {
        seen.add(generatePkce().verifier);
      }
      expect(seen.size).toBe(sampleSize);
    });
  });

  describe('generateState', () => {
    it('returns a hex string of the requested byte length', () => {
      expect(generateState(8)).toMatch(/^[0-9a-f]{16}$/);
      expect(generateState()).toMatch(/^[0-9a-f]{64}$/); // default 32 bytes
    });

    it('produces a fresh value on every call', () => {
      expect(generateState()).not.toBe(generateState());
    });
  });
});
