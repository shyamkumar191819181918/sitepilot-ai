import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyRequestUser: vi.fn(),
  findFindingByIdForUser: vi.fn(),
  getFixProposalRepository: vi.fn(),
  createAIProviderAdapter: vi.fn(),
  getServerConfig: vi.fn(),
  getConfiguredAIApiKey: vi.fn(),
  genBurstCheck: vi.fn(),
  reviewBurstCheck: vi.fn(),
}));

vi.mock('@/lib/firebase/admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/admin')>(
    '@/lib/firebase/admin'
  );
  return { ...actual, verifyRequestUser: mocks.verifyRequestUser };
});

vi.mock('@/lib/db/scan-repository', () => ({
  getScanRepository: () => ({ findFindingByIdForUser: mocks.findFindingByIdForUser }),
}));

vi.mock('@/lib/db/fix-repository', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/fix-repository')>(
    '@/lib/db/fix-repository'
  );
  return { ...actual, getFixProposalRepository: mocks.getFixProposalRepository };
});

vi.mock('@/lib/ai/provider-adapter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/provider-adapter')>(
    '@/lib/ai/provider-adapter'
  );
  return { ...actual, createAIProviderAdapter: mocks.createAIProviderAdapter };
});

vi.mock('@/lib/env/server', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env/server')>('@/lib/env/server');
  return {
    ...actual,
    getServerConfig: mocks.getServerConfig,
    getConfiguredAIApiKey: mocks.getConfiguredAIApiKey,
  };
});

vi.mock('@/lib/security/rate-limiter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/security/rate-limiter')>(
    '@/lib/security/rate-limiter'
  );
  return {
    ...actual,
    fixGenerateBurstLimiter: { check: mocks.genBurstCheck },
    fixReviewBurstLimiter: { check: mocks.reviewBurstCheck },
  };
});

import { AuthServiceUnavailableError } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { FixConflictError } from '@/lib/db/fix-repository';
import { AIProviderError } from '@/lib/ai/types';
import { GET as findingFixGET, POST as findingFixPOST } from '@/app/api/findings/[id]/fix/route';
import { GET as fixesListGET } from '@/app/api/fixes/route';
import { GET as fixDetailGET } from '@/app/api/fixes/[id]/route';
import { POST as fixApprovePOST } from '@/app/api/fixes/[id]/approve/route';
import { POST as fixRejectPOST } from '@/app/api/fixes/[id]/reject/route';
import { POST as fixReopenPOST } from '@/app/api/fixes/[id]/reopen/route';
import { computeCanonicalPatchHash } from '@/lib/fixes/patch-hash';
import { MAX_FIX_API_BODY_BYTES } from '@/lib/security/request-body';
import type { FindingRecord, FixProposalRecord } from '@/types/domain';

const FINDING_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '55555555-5555-4555-8555-555555555555';

const SAMPLE_FINDING: FindingRecord = {
  id: FINDING_ID,
  scanId: '22222222-2222-4222-8222-222222222222',
  category: 'accessibility',
  sourceEngine: 'pagespeed-insights',
  ruleId: 'label',
  title: 'Missing label',
  description: 'Input lacks label.',
  severity: 'critical',
  priority: 92,
  priorityReason: 'Category=accessibility',
  evidence: { itemCount: 1 },
  affectedUrl: 'https://example.com/',
  affectedElement: '<input id="q">',
  metricValue: null,
  metricUnit: null,
  documentationUrl: 'https://dequeuniversity.com/rules/axe/4.8/label',
  recommendedAction: 'Add a label.',
  createdAt: '2026-12-26T12:00:00.000Z',
};

const PATCH_HASH = computeCanonicalPatchHash({
  findingId: FINDING_ID,
  ruleId: 'label',
  proposalType: 'recommendation',
  sourceAvailability: 'scanner_reported_element',
  isIllustrative: true,
  title: 'Add label',
  summary: 'Summary',
  rationale: 'Rationale',
  actionSteps: ['Step 1'],
  targetSelector: null,
  originalSnippet: '<input id="q">',
  patchContent: null,
  language: null,
  assumptions: ['No repo attached.'],
  limitations: ['No external modification.'],
  documentationLinks: ['https://dequeuniversity.com/rules/axe/4.8/label'],
});

const SAMPLE_PROPOSAL: FixProposalRecord = {
  id: PROPOSAL_ID,
  findingId: FINDING_ID,
  userId: 'user-owner',
  status: 'PENDING_APPROVAL',
  version: 1,
  proposalType: 'recommendation',
  patchContent: null,
  patchHash: PATCH_HASH,
  assumptions: ['No repo attached.'],
  limitations: ['No external modification.'],
  validation: {
    title: 'Add label',
    summary: 'Summary',
    rationale: 'Rationale',
    actionSteps: ['Step 1'],
    originalSnippet: '<input id="q">',
    targetSelector: null,
    sourceAvailability: 'scanner_reported_element',
    isIllustrative: true,
    language: null,
    provider: 'rule-fallback',
    model: null,
    mode: 'simple',
    usedRuleFallback: true,
    fallbackReason: 'AI_NOT_CONFIGURED',
    warnings: [],
    documentationLinks: ['https://dequeuniversity.com/rules/axe/4.8/label'],
    appliedToExternalSite: false,
  },
  createdAt: '2026-12-26T12:00:00.000Z',
  updatedAt: '2026-12-26T12:00:00.000Z',
};

function makePost(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:8080${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function makeChunkedPost(path: string, totalBytes: number, headers: Record<string, string> = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let sent = 0;
      const chunk = encoder.encode('a'.repeat(1024));
      while (sent < totalBytes) {
        const size = Math.min(chunk.byteLength, totalBytes - sent);
        controller.enqueue(chunk.slice(0, size));
        sent += size;
      }
      controller.close();
    },
  });
  return new Request(`http://localhost:8080${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: stream,
    duplex: 'half',
  } as RequestInit);
}

function makeFixRepoMock() {
  return {
    createProposal: vi.fn().mockImplementation(async (input) => ({
      ...SAMPLE_PROPOSAL,
      ...input,
      id: PROPOSAL_ID,
      version: 1,
    })),
    listByUser: vi.fn().mockResolvedValue([SAMPLE_PROPOSAL]),
    listByFindingForUser: vi.fn().mockResolvedValue([SAMPLE_PROPOSAL]),
    findProposalByIdForUser: vi.fn().mockImplementation(async (id: string, uid: string) =>
      id === PROPOSAL_ID && uid === 'user-owner' ? SAMPLE_PROPOSAL : null
    ),
    findBundleByIdForUser: vi.fn().mockImplementation(async (id: string, uid: string) =>
      id === PROPOSAL_ID && uid === 'user-owner'
        ? { proposal: SAMPLE_PROPOSAL, finding: SAMPLE_FINDING, reviews: [] }
        : null
    ),
    transitionProposalWithReview: vi.fn().mockImplementation(async (input) => ({
      proposal: {
        ...SAMPLE_PROPOSAL,
        status: input.targetStatus,
        version: input.expectedVersion + 1,
      },
      review: {
        id: '66666666-6666-4666-8666-666666666666',
        fixProposalId: input.proposalId,
        userId: input.userId,
        decision: input.decision,
        patchHashReviewed: input.expectedPatchHash,
        comment: input.comment,
        createdAt: '2026-12-26T12:01:00.000Z',
      },
    })),
    getDailyAIRequestCount: vi.fn().mockResolvedValue(0),
    incrementDailyAIRequestCount: vi.fn().mockResolvedValue(1),
    recordActivity: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getServerConfig.mockReturnValue({
    aiProvider: 'none',
    aiModel: 'gemini-helium',
    aiApiKeyConfigured: false,
    aiRequestTimeoutMs: 5000,
    aiEnableRuleFallback: true,
    maxAiRequestsPerUserPerDay: 10,
  });
  mocks.getConfiguredAIApiKey.mockReturnValue(null);
  mocks.genBurstCheck.mockReturnValue({ allowed: true, remaining: 4, retryAfterSeconds: 0 });
  mocks.reviewBurstCheck.mockReturnValue({ allowed: true, remaining: 14, retryAfterSeconds: 0 });
  mocks.verifyRequestUser.mockResolvedValue({ uid: 'user-owner', email: 'owner@example.com' });
  mocks.findFindingByIdForUser.mockImplementation(async (id: string, uid: string) =>
    id === FINDING_ID && uid === 'user-owner' ? SAMPLE_FINDING : null
  );
  mocks.getFixProposalRepository.mockReturnValue(makeFixRepoMock());
  mocks.createAIProviderAdapter.mockReturnValue({ providerId: 'rule-fallback' });
});

describe('POST/GET /api/findings/[id]/fix', () => {
  const ctx = { params: Promise.resolve({ id: FINDING_ID }) };

  it('creates PENDING_APPROVAL proposal (201) with version 1 and appliedToExternalSite:false', async () => {
    const res = await findingFixPOST(
      makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'developer' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.proposal.status).toBe('PENDING_APPROVAL');
    expect(body.proposal.version).toBe(1);
    expect(body.appliedToExternalSite).toBe(false);
    expect(mocks.createAIProviderAdapter).toHaveBeenCalledTimes(1);

    mocks.createAIProviderAdapter.mockClear();
    const listRes = await findingFixGET(
      new Request(`http://localhost:8080/api/findings/${FINDING_ID}/fix`),
      ctx
    );
    expect(listRes.status).toBe(200);
    expect(mocks.createAIProviderAdapter).not.toHaveBeenCalled();
  });

  it('enforces CSRF, Auth-before-body-parse, burst limit, streaming 16KB body cap (413), validation, 404 cross-user, and 503', async () => {
    expect(
      (
        await findingFixPOST(
          makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple' }, { Origin: 'https://evil.example' }),
          ctx
        )
      ).status
    ).toBe(403);

    // Unauthenticated malformed/oversized body MUST return 401 (auth runs before body parsing)
    mocks.verifyRequestUser.mockResolvedValueOnce(null);
    const unauthOversized = await findingFixPOST(
      makeChunkedPost(`/api/findings/${FINDING_ID}/fix`, MAX_FIX_API_BODY_BYTES + 2048, {
        Authorization: 'Bearer bad',
      }),
      ctx
    );
    expect(unauthOversized.status).toBe(401);

    // Chunked oversized body without Content-Length returns 413
    const oversized = await findingFixPOST(
      makeChunkedPost(`/api/findings/${FINDING_ID}/fix`, MAX_FIX_API_BODY_BYTES + 2048, {
        Authorization: 'Bearer t',
      }),
      ctx
    );
    expect(oversized.status).toBe(413);
    expect((await oversized.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

    // Removed forceRefresh and spoofed userId rejected by strict schema
    expect(
      (
        await findingFixPOST(
          makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple', forceRefresh: true }, { Authorization: 'Bearer t' }),
          ctx
        )
      ).status
    ).toBe(400);
    expect(
      (
        await findingFixPOST(
          makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple', userId: 'spoof' }, { Authorization: 'Bearer t' }),
          ctx
        )
      ).status
    ).toBe(400);

    mocks.verifyRequestUser.mockResolvedValueOnce({ uid: 'other-user' });
    expect(
      (
        await findingFixPOST(
          makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple' }, { Authorization: 'Bearer t' }),
          ctx
        )
      ).status
    ).toBe(404);

    mocks.genBurstCheck.mockReturnValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 30 });
    const burst = await findingFixPOST(
      makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(burst.status).toBe(429);
    expect(burst.headers.get('Retry-After')).toBe('30');

    mocks.getFixProposalRepository.mockImplementationOnce(() => {
      throw new DatabaseNotConfiguredError();
    });
    expect(
      (
        await findingFixPOST(
          makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple' }, { Authorization: 'Bearer t' }),
          ctx
        )
      ).status
    ).toBe(503);
  });
});

describe('Non-AI read and review routes operate independently of AI provider configuration', () => {
  const ctx = { params: Promise.resolve({ id: PROPOSAL_ID }) };

  it('succeeds even when AI_PROVIDER=openai and createAIProviderAdapter would throw 503', async () => {
    mocks.getServerConfig.mockReturnValue({
      aiProvider: 'openai',
      aiModel: null,
      aiApiKeyConfigured: false,
      aiRequestTimeoutMs: 5000,
      aiEnableRuleFallback: false,
      maxAiRequestsPerUserPerDay: 10,
    });
    mocks.createAIProviderAdapter.mockImplementation(() => {
      throw new AIProviderError('AI_PROVIDER_UNSUPPORTED', 'Unsupported AI provider.', false);
    });

    const listRes = await fixesListGET(new Request('http://localhost:8080/api/fixes'));
    expect(listRes.status).toBe(200);

    const detailRes = await fixDetailGET(new Request(`http://localhost:8080/api/fixes/${PROPOSAL_ID}`), ctx);
    expect(detailRes.status).toBe(200);

    const approveRes = await fixApprovePOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/approve`,
        { expectedPatchHash: PATCH_HASH, expectedVersion: 1 },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).proposal.version).toBe(2);

    const rejectRes = await fixRejectPOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/reject`,
        { expectedPatchHash: PATCH_HASH, expectedVersion: 1, comment: 'Nope' },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(rejectRes.status).toBe(200);

    const rejectedRepo = makeFixRepoMock();
    rejectedRepo.findProposalByIdForUser.mockResolvedValueOnce({
      ...SAMPLE_PROPOSAL,
      status: 'REJECTED',
      version: 2,
    });
    mocks.getFixProposalRepository.mockReturnValueOnce(rejectedRepo);
    const reopenRes = await fixReopenPOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/reopen`,
        { expectedPatchHash: PATCH_HASH, expectedVersion: 2, comment: 'Re-review', confirmed: true },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(reopenRes.status).toBe(200);
    expect(mocks.createAIProviderAdapter).not.toHaveBeenCalled();

    // Generation route MUST still call createAIProviderAdapter and return 503
    const genRes = await findingFixPOST(
      makePost(`/api/findings/${FINDING_ID}/fix`, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      { params: Promise.resolve({ id: FINDING_ID }) }
    );
    expect(genRes.status).toBe(503);
    expect(mocks.createAIProviderAdapter).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/fixes/[id]/approve, /reject (incl. revoke), /reopen security matrix', () => {
  const ctx = { params: Promise.resolve({ id: PROPOSAL_ID }) };

  it('validates CSRF, stale hash, stale version, cross-user 404, revoke confirmation/reason, reopen, duplicate 409, and burst limit', async () => {
    expect(
      (
        await fixApprovePOST(
          makePost(
            `/api/fixes/${PROPOSAL_ID}/approve`,
            { expectedPatchHash: PATCH_HASH, expectedVersion: 1 },
            { Origin: 'https://attacker.example' }
          ),
          ctx
        )
      ).status
    ).toBe(403);

    // Cross-user 404 on approve, reject, reopen
    for (const [fn, path, extra] of [
      [fixApprovePOST, 'approve', {}],
      [fixRejectPOST, 'reject', { comment: 'no' }],
      [fixReopenPOST, 'reopen', { comment: 're-open', confirmed: true }],
    ] as const) {
      mocks.verifyRequestUser.mockResolvedValueOnce({ uid: 'other-user' });
      const res = await fn(
        makePost(
          `/api/fixes/${PROPOSAL_ID}/${path}`,
          { expectedPatchHash: PATCH_HASH, expectedVersion: 1, ...extra },
          { Authorization: 'Bearer t' }
        ),
        ctx
      );
      expect(res.status).toBe(404);
    }

    // Stale patch hash (409)
    const staleHash = await fixApprovePOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/approve`,
        { expectedPatchHash: `sha256:${'0'.repeat(64)}`, expectedVersion: 1 },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(staleHash.status).toBe(409);
    expect((await staleHash.json()).error.code).toBe('PATCH_HASH_MISMATCH');

    // Stale expectedVersion (409)
    const staleVer = await fixApprovePOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/approve`,
        { expectedPatchHash: PATCH_HASH, expectedVersion: 99 },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(staleVer.status).toBe(409);
    expect((await staleVer.json()).error.code).toBe('CONCURRENT_CONFLICT');

    // Duplicate approve returns 409
    const approvedRepo = makeFixRepoMock();
    approvedRepo.findProposalByIdForUser.mockResolvedValue({
      ...SAMPLE_PROPOSAL,
      status: 'APPROVED',
      version: 2,
    });
    mocks.getFixProposalRepository.mockReturnValueOnce(approvedRepo);
    expect(
      (
        await fixApprovePOST(
          makePost(
            `/api/fixes/${PROPOSAL_ID}/approve`,
            { expectedPatchHash: PATCH_HASH, expectedVersion: 2 },
            { Authorization: 'Bearer t' }
          ),
          ctx
        )
      ).status
    ).toBe(409);

    // Revoke missing confirmation -> 400
    mocks.getFixProposalRepository.mockReturnValueOnce(approvedRepo);
    expect(
      (
        await fixRejectPOST(
          makePost(
            `/api/fixes/${PROPOSAL_ID}/reject`,
            { expectedPatchHash: PATCH_HASH, expectedVersion: 2, revoke: false, confirmed: false },
            { Authorization: 'Bearer t' }
          ),
          ctx
        )
      ).status
    ).toBe(400);

    // Valid revoke -> 200 REVOKED
    mocks.getFixProposalRepository.mockReturnValueOnce(approvedRepo);
    const revoked = await fixRejectPOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/reject`,
        {
          expectedPatchHash: PATCH_HASH,
          expectedVersion: 2,
          revoke: true,
          confirmed: true,
          comment: 'Found regression in staging.',
        },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(revoked.status).toBe(200);
    const revokedBody = await revoked.json();
    expect(revokedBody.proposal.status).toBe('REJECTED');
    expect(revokedBody.review.decision).toBe('REVOKED');

    // Simulated transactional conflict -> 409
    const conflictRepo = makeFixRepoMock();
    conflictRepo.transitionProposalWithReview.mockRejectedValueOnce(
      new FixConflictError('CONCURRENT_CONFLICT', 'State changed concurrently.')
    );
    mocks.getFixProposalRepository.mockReturnValueOnce(conflictRepo);
    expect(
      (
        await fixApprovePOST(
          makePost(
            `/api/fixes/${PROPOSAL_ID}/approve`,
            { expectedPatchHash: PATCH_HASH, expectedVersion: 1 },
            { Authorization: 'Bearer t' }
          ),
          ctx
        )
      ).status
    ).toBe(409);

    // Reopen burst 429 + Retry-After
    mocks.reviewBurstCheck.mockReturnValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 18 });
    const burst = await fixApprovePOST(
      makePost(
        `/api/fixes/${PROPOSAL_ID}/approve`,
        { expectedPatchHash: PATCH_HASH, expectedVersion: 1 },
        { Authorization: 'Bearer t' }
      ),
      ctx
    );
    expect(burst.status).toBe(429);
    expect(burst.headers.get('Retry-After')).toBe('18');

    // Auth 503 check
    mocks.verifyRequestUser.mockRejectedValueOnce(new AuthServiceUnavailableError());
    expect(
      (await fixDetailGET(new Request(`http://localhost:8080/api/fixes/${PROPOSAL_ID}`), ctx)).status
    ).toBe(503);
  });
});
