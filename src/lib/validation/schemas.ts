import { z } from 'zod';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';
import type { FixProposalStatus } from '@/types/domain';

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Enter your password.').max(128),
});

export const signupSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Enter your name (at least 2 characters).')
      .max(80, 'Name must be 80 characters or fewer.'),
    email: z.string().trim().email('Enter a valid email address.').max(254),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters long.')
      .max(128)
      .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
      .regex(/[0-9]/, 'Password must contain at least one number.'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
});

export const publicUrlField = z.string().superRefine((val, ctx) => {
  const result = validatePublicWebsiteUrl(val);
  if (!result.valid) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: result.errorMessage ?? 'Invalid public URL.',
    });
  }
});

const SITE_CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

const siteNameField = z
  .string()
  .superRefine((val, ctx) => {
    if (SITE_CONTROL_CHAR_PATTERN.test(val)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Project name must not contain control characters.',
      });
      return;
    }
    const trimmed = val.trim();
    if (trimmed.length < 2) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a project name (at least 2 characters).',
      });
      return;
    }
    if (trimmed.length > 100) {
      ctx.addIssue({
        code: 'custom',
        message: 'Project name must be 100 characters or fewer.',
      });
    }
  })
  .transform((val) => val.trim());

export const createSiteSchema = z
  .object({
    name: siteNameField,
    url: publicUrlField,
  })
  .strict();

export const updateSiteSchema = z
  .object({
    name: siteNameField.optional(),
    url: publicUrlField.optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.url !== undefined, {
    message: 'Provide at least one field to update.',
  });

export const createScanSchema = z.object({
  siteId: z.string().uuid('Provide a valid website project identifier.'),
  url: publicUrlField,
  deviceProfile: z.enum(['mobile', 'desktop', 'both']).default('mobile'),
});

export const rescanSchema = z.object({
  deviceProfile: z.enum(['mobile', 'desktop', 'both']).optional(),
});

export const aiExplanationOutputSchema = z.object({
  summary: z.string().min(1).max(600),
  plain_language_explanation: z.string().min(1).max(2000),
  technical_explanation: z.string().min(1).max(3000),
  impact: z.string().min(1).max(1000),
  recommended_steps: z.array(z.string().min(1).max(500)).min(1).max(10),
  code_example: z.string().max(4000).nullable(),
  assumptions: z.array(z.string().max(500)).max(10),
  limitations: z.array(z.string().max(500)).max(10),
  confidence: z.enum(['high', 'medium', 'low']),
});

export type AIExplanationOutput = z.infer<typeof aiExplanationOutputSchema>;

export const explainFindingRequestSchema = z.object({
  mode: z.enum(['simple', 'developer']).default('simple'),
  forceRefresh: z.boolean().optional().default(false),
});

export type ExplainFindingRequestInput = z.infer<typeof explainFindingRequestSchema>;

export const ALLOWED_DOC_HOSTNAMES = new Set([
  'developer.chrome.com',
  'web.dev',
  'dequeuniversity.com',
  'developers.google.com',
  'developer.mozilla.org',
  'www.w3.org',
]);

export const safeDocumentationUrlSchema = z
  .string()
  .url()
  .max(500)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        parsed.protocol === 'https:' &&
        parsed.username === '' &&
        parsed.password === '' &&
        ALLOWED_DOC_HOSTNAMES.has(parsed.hostname.toLowerCase())
      );
    } catch {
      return false;
    }
  }, 'Documentation link must use HTTPS without embedded credentials on an approved reference domain.');

export const recommendationDifficultySchema = z.enum(['easy', 'moderate', 'hard']);

export const recommendationItemSchema = z.object({
  title: z.string().min(1).max(200),
  rationale: z.string().min(1).max(1200),
  action_steps: z.array(z.string().min(1).max(400)).min(1).max(8),
  difficulty: recommendationDifficultySchema,
  expected_benefit: z.string().min(1).max(600),
  documentation_links: z.array(safeDocumentationUrlSchema).max(5),
  finding_id: z.string().min(1).max(128),
  rule_id: z.string().min(1).max(128),
  category: z.enum(['performance', 'seo', 'accessibility', 'best-practices']),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'informational']),
  priority: z.number().int().min(0).max(100),
});

export const aiRecommendationsOutputSchema = z.object({
  summary: z.string().min(1).max(600),
  recommendations: z.array(recommendationItemSchema).min(1).max(6),
  assumptions: z.array(z.string().max(400)).max(8),
  limitations: z.array(z.string().max(400)).max(8),
});

export type AIRecommendationsOutput = z.infer<typeof aiRecommendationsOutputSchema>;

export const recommendationsRequestSchema = z.object({
  mode: z.enum(['simple', 'developer']).default('simple'),
  forceRefresh: z.boolean().optional().default(false),
});

export type RecommendationsRequestInput = z.infer<typeof recommendationsRequestSchema>;

/**
 * Fix proposal state machine (SITEPILOT_MASTER_SPEC.md section 8.3).
 * All transitions must be validated server-side and recorded in fix_reviews / activity_logs.
 */
export const ALLOWED_FIX_TRANSITIONS: Record<FixProposalStatus, readonly FixProposalStatus[]> = {
  DRAFT: ['PENDING_APPROVAL', 'FAILED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'FAILED'],
  APPROVED: ['SUBMITTED_FOR_REVIEW', 'REJECTED', 'FAILED'],
  REJECTED: ['DRAFT', 'PENDING_APPROVAL'],
  SUBMITTED_FOR_REVIEW: ['CLOSED', 'FAILED'],
  CLOSED: [],
  FAILED: ['DRAFT'],
};

export function canTransitionFixProposal(
  from: FixProposalStatus,
  to: FixProposalStatus
): boolean {
  return ALLOWED_FIX_TRANSITIONS[from].includes(to);
}

export const MAX_FIX_PATCH_CHARS = 16_000;
export const MAX_FIX_ORIGINAL_SNIPPET_CHARS = 4_000;
export const MAX_FIX_COMMENT_CHARS = 1_000;

export const mvpFixProposalTypeSchema = z.enum(['recommendation', 'code_snippet']);

export const sha256PatchHashSchema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/, 'Provide a valid SHA-256 patch hash (sha256:<64 hex chars>).');

export const fixProposalStatusFilterSchema = z.enum([
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'SUBMITTED_FOR_REVIEW',
  'CLOSED',
  'FAILED',
]);

export const createFixProposalRequestSchema = z
  .object({
    mode: z.enum(['simple', 'developer']).default('simple'),
  })
  .strict();

export const aiFixProposalOutputSchema = z
  .object({
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(600),
    rationale: z.string().min(1).max(1500),
    proposal_type: mvpFixProposalTypeSchema,
    action_steps: z.array(z.string().min(1).max(400)).min(1).max(8),
    original_snippet: z.string().max(MAX_FIX_ORIGINAL_SNIPPET_CHARS).nullable(),
    target_selector: z.string().max(300).nullable(),
    patch_content: z.string().max(MAX_FIX_PATCH_CHARS).nullable(),
    language: z.string().min(1).max(40).nullable(),
    assumptions: z.array(z.string().min(1).max(400)).max(10),
    limitations: z.array(z.string().min(1).max(400)).max(10),
    documentation_links: z.array(safeDocumentationUrlSchema).max(5),
  })
  .superRefine((data, ctx) => {
    if (data.proposal_type === 'code_snippet' && (!data.patch_content || !data.patch_content.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['patch_content'],
        message: 'code_snippet proposals must include non-empty illustrative patch_content.',
      });
    }
    if (data.proposal_type === 'recommendation' && data.patch_content !== null && data.patch_content.trim().length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['patch_content'],
        message: 'recommendation proposals must not include executable patch_content.',
      });
    }
  });

export type AIFixProposalOutput = z.infer<typeof aiFixProposalOutputSchema>;

export const expectedVersionSchema = z
  .number()
  .int('Proposal version must be an integer.')
  .min(1, 'Provide a valid proposal version (>= 1).');

export const approveFixRequestSchema = z
  .object({
    expectedPatchHash: sha256PatchHashSchema,
    expectedVersion: expectedVersionSchema,
    comment: z.string().trim().max(MAX_FIX_COMMENT_CHARS).optional(),
  })
  .strict();

export const rejectFixRequestSchema = z
  .object({
    expectedPatchHash: sha256PatchHashSchema,
    expectedVersion: expectedVersionSchema,
    comment: z.string().trim().max(MAX_FIX_COMMENT_CHARS).optional(),
    revoke: z.boolean().optional().default(false),
    confirmed: z.boolean().optional().default(false),
  })
  .strict();

export const reopenFixRequestSchema = z
  .object({
    expectedPatchHash: sha256PatchHashSchema,
    expectedVersion: expectedVersionSchema,
    comment: z
      .string()
      .trim()
      .min(3, 'Provide a brief reason (at least 3 characters) to reopen this proposal.')
      .max(MAX_FIX_COMMENT_CHARS),
    confirmed: z.literal(true, {
      message: 'Explicit confirmation is required to reopen a rejected proposal.',
    }),
  })
  .strict();
