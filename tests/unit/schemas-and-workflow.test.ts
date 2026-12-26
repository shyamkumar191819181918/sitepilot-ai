import { describe, expect, it } from 'vitest';
import {
  aiExplanationOutputSchema,
  canTransitionFixProposal,
  createSiteSchema,
  forgotPasswordSchema,
  loginSchema,
  signupSchema,
} from '@/lib/validation/schemas';

describe('Authentication and site Zod schemas', () => {
  it('validates signup password strength and confirmation match', () => {
    const ok = signupSchema.safeParse({
      displayName: 'Alex Rivera',
      email: 'alex@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    expect(ok.success).toBe(true);

    const mismatch = signupSchema.safeParse({
      displayName: 'Alex Rivera',
      email: 'alex@example.com',
      password: 'Password123',
      confirmPassword: 'Password999',
    });
    expect(mismatch.success).toBe(false);

    const weak = signupSchema.safeParse({
      displayName: 'Alex Rivera',
      email: 'alex@example.com',
      password: 'short',
      confirmPassword: 'short',
    });
    expect(weak.success).toBe(false);
  });

  it('validates login and forgot password inputs', () => {
    expect(loginSchema.safeParse({ email: 'bad-email', password: 'x' }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'secret' }).success).toBe(true);
    expect(forgotPasswordSchema.safeParse({ email: 'user@example.com' }).success).toBe(true);
  });

  it('validates createSiteSchema with SSRF guard', () => {
    expect(
      createSiteSchema.safeParse({ name: 'Example', url: 'https://example.com' }).success
    ).toBe(true);
    expect(
      createSiteSchema.safeParse({ name: 'Internal', url: 'http://127.0.0.1' }).success
    ).toBe(false);
  });
});

describe('Fix proposal state machine', () => {
  it('enforces allowed server-side transitions', () => {
    expect(canTransitionFixProposal('DRAFT', 'PENDING_APPROVAL')).toBe(true);
    expect(canTransitionFixProposal('PENDING_APPROVAL', 'APPROVED')).toBe(true);
    expect(canTransitionFixProposal('PENDING_APPROVAL', 'REJECTED')).toBe(true);
    expect(canTransitionFixProposal('APPROVED', 'SUBMITTED_FOR_REVIEW')).toBe(true);
    // Disallow skipping human approval directly from DRAFT -> SUBMITTED_FOR_REVIEW
    expect(canTransitionFixProposal('DRAFT', 'SUBMITTED_FOR_REVIEW')).toBe(false);
    expect(canTransitionFixProposal('CLOSED', 'APPROVED')).toBe(false);
  });
});

describe('AI structured explanation schema', () => {
  it('accepts valid evidence-grounded structured JSON and rejects invalid confidence', () => {
    const valid = {
      summary: 'Missing meta description on landing page.',
      plain_language_explanation: 'Search engines lack a summary snippet.',
      technical_explanation: 'Rule meta-description failed.',
      impact: 'Lower clarity in search results.',
      recommended_steps: ['Add a concise meta description tag.'],
      code_example: '<meta name="description" content="Example" />',
      assumptions: ['Based on stored finding only.'],
      limitations: ['Does not guarantee search indexing.'],
      confidence: 'high',
    };
    expect(aiExplanationOutputSchema.safeParse(valid).success).toBe(true);
    expect(
      aiExplanationOutputSchema.safeParse({ ...valid, confidence: 'certain' }).success
    ).toBe(false);
  });
});
