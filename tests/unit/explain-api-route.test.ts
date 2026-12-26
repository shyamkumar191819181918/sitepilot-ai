import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyRequestUser: vi.fn(),
  findFindingByIdForUser: vi.fn(),
  getAIExplanationRepository: vi.fn(),
  getAIRecommendationsRepository: vi.fn(),
  createAIProviderAdapter: vi.fn(),
  getServerConfig: vi.fn(),
  getConfiguredAIApiKey: vi.fn(),
  burstCheck: vi.fn(),
}));

vi.mock('@/lib/firebase/admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/admin')>(
    '@/lib/firebase/admin'
  );
  return {
    ...actual,
    verifyRequestUser: mocks.verifyRequestUser,
  };
});

vi.mock('@/lib/db/scan-repository', () => ({
  getScanRepository: () => ({
    findFindingByIdForUser: mocks.findFindingByIdForUser,
  }),
}));

vi.mock('@/lib/db/ai-repository', () => ({
  getAIExplanationRepository: mocks.getAIExplanationRepository,
  getAIRecommendationsRepository: mocks.getAIRecommendationsRepository,
}));

vi.mock('@/lib/ai/provider-adapter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/provider-adapter')>(
    '@/lib/ai/provider-adapter'
  );
  return {
    ...actual,
    createAIProviderAdapter: mocks.createAIProviderAdapter,
  };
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
    aiExplainBurstLimiter: {
      check: mocks.burstCheck,
    },
  };
});

import { AuthServiceUnavailableError } from '@/lib/firebase/admin';
import { DatabaseNotConfiguredError } from '@/lib/db/repository';
import { AIProviderError } from '@/lib/ai/types';
import { validateSameOriginForCookiePost } from '@/lib/security/csrf';
import { GET as explainGET, POST as explainPOST } from '@/app/api/findings/[id]/explain/route';
import {
  GET as recGET,
  POST as recPOST,
} from '@/app/api/findings/[id]/recommendations/route';
import type { FindingRecord } from '@/types/domain';

const FINDING_ID = '11111111-1111-4111-8111-111111111111';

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

function makePost(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:8080${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function makeAIRepo(dailyCount = 0) {
  return {
    findLatestByFindingForUser: vi.fn().mockResolvedValue(null),
    saveExplanation: vi.fn().mockImplementation(async (input) => ({
      id: '33333333-3333-4333-8333-333333333333',
      findingId: input.findingId,
      provider: input.provider,
      model: input.model,
      mode: input.mode,
      output: input.output,
      status: input.status,
      createdAt: '2026-12-26T12:00:00.000Z',
    })),
    saveRecommendations: vi.fn().mockImplementation(async (input) => ({
      id: '44444444-4444-4444-8444-444444444444',
      findingId: input.findingId,
      provider: input.provider,
      model: input.model,
      mode: input.mode,
      output: input.output,
      status: input.status,
      createdAt: '2026-12-26T12:00:00.000Z',
    })),
    getDailyAIRequestCount: vi.fn().mockResolvedValue(dailyCount),
    incrementDailyAIRequestCount: vi.fn().mockResolvedValue(dailyCount + 1),
    recordAIActivity: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getServerConfig.mockReturnValue({
    aiProvider: 'gemini',
    aiModel: 'gemini-helium',
    aiApiKeyConfigured: true,
    aiRequestTimeoutMs: 5000,
    aiEnableRuleFallback: false,
    maxAiRequestsPerUserPerDay: 10,
  });
  mocks.getConfiguredAIApiKey.mockReturnValue('test-key');
  mocks.burstCheck.mockReturnValue({ allowed: true, remaining: 4, retryAfterSeconds: 0 });
  mocks.verifyRequestUser.mockResolvedValue({ uid: 'user-owner', email: 'owner@example.com' });
  mocks.findFindingByIdForUser.mockImplementation(async (id: string, uid: string) =>
    id === FINDING_ID && uid === 'user-owner' ? SAMPLE_FINDING : null
  );
  const aiRepo = makeAIRepo(0);
  mocks.getAIExplanationRepository.mockReturnValue(aiRepo);
  mocks.getAIRecommendationsRepository.mockReturnValue(aiRepo);
});

describe('CSRF Origin validation policy', () => {
  it('allows same-origin cookie POST and rejects cross-origin or missing-origin cookie POST', () => {
    expect(
      validateSameOriginForCookiePost(
        makePost('/api/findings/x/explain', {}, { Origin: 'http://localhost:8080' }),
        'http://localhost:8080'
      ).allowed
    ).toBe(true);

    expect(
      validateSameOriginForCookiePost(
        makePost('/api/findings/x/explain', {}, { Origin: 'https://evil.example.com' }),
        'http://localhost:8080'
      ).allowed
    ).toBe(false);

    expect(
      validateSameOriginForCookiePost(makePost('/api/findings/x/explain', {}), 'http://localhost:8080')
        .allowed
    ).toBe(false);
  });

  it('exempts explicit Bearer token non-browser flows regardless of Origin', () => {
    expect(
      validateSameOriginForCookiePost(
        makePost('/api/findings/x/explain', {}, { Authorization: 'Bearer valid-token' }),
        'http://localhost:8080'
      ).allowed
    ).toBe(true);

    expect(
      validateSameOriginForCookiePost(
        makePost(
          '/api/findings/x/explain',
          {},
          { Authorization: 'Bearer valid-token', Origin: 'https://cli.example.com' }
        ),
        'http://localhost:8080'
      ).allowed
    ).toBe(true);
  });
});

describe.each([
  { name: 'explain', GET: explainGET, POST: explainPOST, path: '/api/findings' },
  { name: 'recommendations', GET: recGET, POST: recPOST, path: '/api/findings' },
])('$name route security & error matrix', ({ name, GET, POST }) => {
  const endpoint = `/api/findings/${FINDING_ID}/${name}`;
  const ctx = { params: Promise.resolve({ id: FINDING_ID }) };

  it('rejects malformed UUIDs, invalid JSON, and invalid mode values with 400', async () => {
    const badIdRes = await POST(
      makePost(`/api/findings/not-a-uuid/${name}`, { mode: 'simple' }, { Origin: 'http://localhost:8080' }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(badIdRes.status).toBe(400);
    expect((await badIdRes.json()).error.code).toBe('INVALID_ID');

    const badGetId = await GET(new Request(`http://localhost:8080/api/findings/bad/${name}`), {
      params: Promise.resolve({ id: 'bad' }),
    });
    expect(badGetId.status).toBe(400);

    const badJsonRes = await POST(
      makePost(endpoint, '{bad', { Origin: 'http://localhost:8080' }),
      ctx
    );
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).error.code).toBe('INVALID_JSON');

    const badModeRes = await POST(
      makePost(endpoint, { mode: 'admin' }, { Origin: 'http://localhost:8080' }),
      ctx
    );
    expect(badModeRes.status).toBe(400);
    expect((await badModeRes.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects cross-origin and missing-origin cookie POST requests with 403', async () => {
    const cross = await POST(
      makePost(endpoint, { mode: 'simple' }, { Origin: 'https://attacker.example' }),
      ctx
    );
    expect(cross.status).toBe(403);
    expect((await cross.json()).error.code).toBe('CSRF_ORIGIN_INVALID');

    const missing = await POST(makePost(endpoint, { mode: 'simple' }), ctx);
    expect(missing.status).toBe(403);
  });

  it('returns 503 when auth or database is unconfigured', async () => {
    mocks.verifyRequestUser.mockRejectedValueOnce(new AuthServiceUnavailableError());
    const authRes = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(authRes.status).toBe(503);
    expect((await authRes.json()).error.code).toBe('AUTH_NOT_CONFIGURED');

    if (name === 'explain') {
      mocks.getAIExplanationRepository.mockImplementationOnce(() => {
        throw new DatabaseNotConfiguredError();
      });
    } else {
      mocks.getAIRecommendationsRepository.mockImplementationOnce(() => {
        throw new DatabaseNotConfiguredError();
      });
    }
    const dbRes = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(dbRes.status).toBe(503);
    expect((await dbRes.json()).error.code).toBe('DB_NOT_CONFIGURED');
  });

  it('returns 401 unauthorized and 404 for nonexistent or cross-user findings', async () => {
    mocks.verifyRequestUser.mockResolvedValueOnce(null);
    const unauth = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer bad' }),
      ctx
    );
    expect(unauth.status).toBe(401);
    expect((await unauth.json()).error.code).toBe('UNAUTHORIZED');

    // Nonexistent finding
    mocks.findFindingByIdForUser.mockResolvedValueOnce(null);
    const missing = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(missing.status).toBe(404);

    // Cross-user access
    mocks.verifyRequestUser.mockResolvedValueOnce({ uid: 'other-user', email: 'o@example.com' });
    const crossUser = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(crossUser.status).toBe(404);
  });

  it('returns 429 with Retry-After on burst limit and 429 on daily AI quota exhaustion', async () => {
    mocks.burstCheck.mockReturnValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 42 });
    const burst = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(burst.status).toBe(429);
    expect(burst.headers.get('Retry-After')).toBe('42');
    expect((await burst.json()).error.code).toBe('RATE_LIMITED');

    const fullRepo = makeAIRepo(10);
    if (name === 'explain') {
      mocks.getAIExplanationRepository.mockReturnValueOnce(fullRepo);
    } else {
      mocks.getAIRecommendationsRepository.mockReturnValueOnce(fullRepo);
    }
    mocks.createAIProviderAdapter.mockReturnValueOnce({ providerId: 'gemini' });
    const quota = await POST(
      makePost(endpoint, { mode: 'simple' }, { Authorization: 'Bearer t' }),
      ctx
    );
    expect(quota.status).toBe(429);
    expect((await quota.json()).error.code).toBe('AI_QUOTA_EXCEEDED');
  });

  it('maps timeout, upstream failure, invalid output, missing key, and unavailable model accurately', async () => {
    const scenarios = [
      { code: 'AI_TIMEOUT' as const, status: 502 },
      { code: 'AI_UPSTREAM_ERROR' as const, status: 502 },
      { code: 'AI_INVALID_OUTPUT' as const, status: 502 },
      { code: 'AI_NOT_CONFIGURED' as const, status: 503 },
      { code: 'AI_MODEL_UNAVAILABLE' as const, status: 503 },
    ];

    for (const s of scenarios) {
      mocks.createAIProviderAdapter.mockReturnValueOnce({
        providerId: 'gemini',
        explainFinding: vi.fn().mockRejectedValue(new AIProviderError(s.code, 'safe msg')),
        generateRecommendations: vi
          .fn()
          .mockRejectedValue(new AIProviderError(s.code, 'safe msg')),
      });
      const res = await POST(
        makePost(endpoint, { mode: 'developer' }, { Authorization: 'Bearer t' }),
        ctx
      );
      expect(res.status).toBe(s.status);
      expect((await res.json()).error.code).toBe(s.code);
    }
  });
});
