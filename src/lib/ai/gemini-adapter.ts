import 'server-only';

import { GoogleGenAI } from '@google/genai';
import {
  aiExplanationOutputSchema,
  aiFixProposalOutputSchema,
  aiRecommendationsOutputSchema,
} from '@/lib/validation/schemas';
import {
  AI_EXPLANATION_JSON_SCHEMA,
  AI_FIX_PROPOSAL_JSON_SCHEMA,
  AI_RECOMMENDATIONS_JSON_SCHEMA,
  SITEPILOT_FIX_PROPOSAL_SYSTEM_INSTRUCTION,
  SITEPILOT_RECOMMENDATIONS_SYSTEM_INSTRUCTION,
  SITEPILOT_SYSTEM_INSTRUCTION,
  buildExplanationUserPrompt,
  buildFixProposalUserPrompt,
  buildRecommendationsUserPrompt,
  verifyExplanationGrounding,
  verifyFixProposalGrounding,
  verifyRecommendationsGrounding,
} from './prompt-builder';
import {
  AIProviderError,
  type AIExplanationRequest,
  type AIExplanationResponse,
  type AIFixProposalResponse,
  type AIProviderAdapter,
  type AIRecommendationsResponse,
} from './types';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const MAX_RESPONSE_CHARS = 32_000;

interface DeprecatedModelRule {
  match: (lowerModelId: string) => boolean;
  replacement: string;
  reason: string;
}

/**
 * Verified Gemini model lifecycle rules as of December 26, 2026:
 * - `gemini-4-argon` was deprecated on Dec 15, 2026 (routes to `gemini-4-carbon`).
 * - `gemini-2.5-flash` and `gemini-2.5-pro` (and their deprecated previews) are deprecated.
 * - `gemini-2.5-flash-lite` is NOT deprecated (remains active; newer projects may
 *   still encounter provider access restrictions, handled honestly at call time).
 * - `gemini-2.0-*` and `gemini-1.5-*` are legacy/deprecated.
 */
const DEPRECATED_MODEL_RULES: DeprecatedModelRule[] = [
  {
    match: (m) => m === 'gemini-4-argon' || m.startsWith('gemini-4-argon-'),
    replacement: 'gemini-4-carbon',
    reason: 'deprecated on December 15, 2026 (existing requests route to gemini-4-carbon)',
  },
  {
    match: (m) => m === 'gemini-2.5-flash' || m.startsWith('gemini-2.5-flash-preview'),
    replacement: 'gemini-3.5-flash-lite',
    reason: 'deprecated (effective December 1, 2026, requests route to gemini-3.5-flash-lite)',
  },
  {
    match: (m) =>
      m === 'gemini-2.5-pro' ||
      m.startsWith('gemini-2.5-pro-preview') ||
      m.startsWith('gemini-2.5-computer-use-preview'),
    replacement: 'gemini-3.8-flash',
    reason: 'deprecated (effective December 1, 2026, requests route to gemini-3.8-flash)',
  },
  {
    match: (m) => m === 'gemini-2.5-flash-lite-preview-09-2025',
    replacement: 'gemini-3.1-flash-lite',
    reason: 'deprecated preview model (replaced by gemini-3.1-flash-lite)',
  },
  {
    match: (m) => m.startsWith('gemini-2.0-'),
    replacement: DEFAULT_GEMINI_MODEL,
    reason: 'deprecated Gemini 2.0 model family (shut down June 1, 2026)',
  },
  {
    match: (m) => m.startsWith('gemini-1.5-'),
    replacement: DEFAULT_GEMINI_MODEL,
    reason: 'retired Gemini 1.5 model family',
  },
];

export interface ResolvedGeminiModel {
  model: string;
  substitutedFrom: string | null;
  deprecationWarning: string | null;
}

export function resolveGeminiModel(requestedModel?: string | null): ResolvedGeminiModel {
  const trimmed = requestedModel?.trim() ?? '';
  if (!trimmed) {
    return { model: DEFAULT_GEMINI_MODEL, substitutedFrom: null, deprecationWarning: null };
  }

  const lower = trimmed.toLowerCase();
  const rule = DEPRECATED_MODEL_RULES.find((entry) => entry.match(lower));
  if (rule) {
    return {
      model: rule.replacement,
      substitutedFrom: trimmed,
      deprecationWarning: `Configured model "${trimmed}" is ${rule.reason}; substituted "${rule.replacement}".`,
    };
  }

  return { model: trimmed, substitutedFrom: null, deprecationWarning: null };
}

export interface GeminiInteractionsClient {
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_text?: string | null;
    }>;
  };
}

export interface GeminiExplanationAdapterOptions {
  apiKey: string;
  model?: string | null;
  timeoutMs?: number;
  maxParseRetries?: number;
  clientFactory?: (options: { apiKey: string; timeoutMs: number }) => GeminiInteractionsClient;
}

function defaultClientFactory(options: {
  apiKey: string;
  timeoutMs: number;
}): GeminiInteractionsClient {
  const ai = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: {
      timeout: options.timeoutMs,
    },
  });
  return {
    interactions: {
      create: async (params: Record<string, unknown>) => {
        const res = await ai.interactions.create(
          params as unknown as Parameters<typeof ai.interactions.create>[0]
        );
        return {
          output_text:
            typeof res === 'object' && res !== null && 'output_text' in res
              ? (res as { output_text?: string | null }).output_text ?? null
              : null,
        };
      },
    },
  };
}

function redactSecrets(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join('[REDACTED]');
}

const MODEL_SPECIFIC_400_PATTERN =
  /\b(?:unknown|unsupported|invalid|unavailable|nonexistent|not found|not supported|does not exist|no access to)\b.{0,40}\bmodel\b|\bmodel\b.{0,40}\b(?:not found|not supported|unsupported|unknown|invalid|unavailable|does not exist|is not available|deprecated|shut down|retired)\b/i;

function mapGeminiError(err: unknown, apiKey: string, model: string): AIProviderError {
  if (err instanceof AIProviderError) return err;

  const status =
    typeof err === 'object' && err !== null
      ? Number(
          (err as { status?: unknown; statusCode?: unknown; code?: unknown }).status ??
            (err as { statusCode?: unknown }).statusCode ??
            NaN
        )
      : NaN;
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const safeLower = redactSecrets(rawMessage, apiKey).toLowerCase();

  if (
    safeLower.includes('timeout') ||
    safeLower.includes('timed out') ||
    safeLower.includes('aborterror') ||
    safeLower.includes('aborted')
  ) {
    return new AIProviderError(
      'AI_TIMEOUT',
      'The AI request timed out before completing.',
      true
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    safeLower.includes('api key') ||
    safeLower.includes('unauthenticated') ||
    safeLower.includes('permission denied')
  ) {
    return new AIProviderError(
      'AI_AUTH_ERROR',
      'The configured Gemini AI credentials or model access permissions were rejected by the provider.',
      false
    );
  }

  if (status === 404 || (status === 400 && MODEL_SPECIFIC_400_PATTERN.test(safeLower))) {
    return new AIProviderError(
      'AI_MODEL_UNAVAILABLE',
      `The configured Gemini model "${model}" is unsupported, unavailable, or inaccessible for this account.`,
      false
    );
  }

  if (status === 400) {
    return new AIProviderError(
      'AI_UPSTREAM_ERROR',
      'The Gemini API rejected the request payload.',
      false
    );
  }

  if (
    status === 429 ||
    safeLower.includes('quota') ||
    safeLower.includes('rate limit') ||
    safeLower.includes('resource_exhausted')
  ) {
    return new AIProviderError(
      'AI_QUOTA_EXCEEDED',
      'The Gemini API quota or rate limit was temporarily reached.',
      true
    );
  }

  return new AIProviderError(
    'AI_UPSTREAM_ERROR',
    'The Gemini AI provider could not complete the request.',
    true
  );
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > MAX_RESPONSE_CHARS) {
    throw new Error('AI response was empty or exceeded maximum size.');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1]);
    }
    throw new Error('AI response was not valid JSON.');
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new AIProviderError('AI_TIMEOUT', 'AI request exceeded timeout.', true));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Server-side Google Gemini adapter using the official `@google/genai`
 * Interactions API (`ai.interactions.create`) with strict structured JSON
 * output, `store: false` privacy opt-out, Zod validation, grounding rejection,
 * prompt-injection boundaries, bounded parse retries, and zero API key leakage.
 */
export class GeminiExplanationAdapter implements AIProviderAdapter {
  readonly providerId = 'gemini';

  private readonly apiKey: string;
  private readonly model: string;
  private readonly modelSubstitutedFrom: string | null;
  private readonly deprecationWarning: string | null;
  private readonly timeoutMs: number;
  private readonly maxParseRetries: number;
  private readonly client: GeminiInteractionsClient;

  constructor(options: GeminiExplanationAdapterOptions) {
    const trimmedKey = options.apiKey.trim();
    if (!trimmedKey) {
      throw new AIProviderError(
        'AI_NOT_CONFIGURED',
        'Gemini API key is missing. Configure AI_API_KEY (or GEMINI_API_KEY) on the server.',
        false
      );
    }

    const resolvedModel = resolveGeminiModel(options.model);
    this.apiKey = trimmedKey;
    this.model = resolvedModel.model;
    this.modelSubstitutedFrom = resolvedModel.substitutedFrom;
    this.deprecationWarning = resolvedModel.deprecationWarning;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxParseRetries = Math.min(2, Math.max(0, options.maxParseRetries ?? 1));
    const factory = options.clientFactory ?? defaultClientFactory;
    this.client = factory({ apiKey: this.apiKey, timeoutMs: this.timeoutMs });
  }

  async explainFinding(request: AIExplanationRequest): Promise<AIExplanationResponse> {
    const userPrompt = buildExplanationUserPrompt(request);
    let lastRetryHint =
      'Return ONLY a strictly valid JSON object matching every required field and length constraint.';

    for (let attempt = 0; attempt <= this.maxParseRetries; attempt += 1) {
      const retryNote = attempt > 0 ? `\n\nYour previous response was rejected. ${lastRetryHint}` : '';

      let rawText: string | null | undefined;
      try {
        const interaction = await withTimeout(
          this.client.interactions.create({
            model: this.model,
            system_instruction: SITEPILOT_SYSTEM_INSTRUCTION,
            input: `${userPrompt}${retryNote}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: AI_EXPLANATION_JSON_SCHEMA,
            },
            generation_config: {
              max_output_tokens: 2048,
            },
          }),
          this.timeoutMs
        );
        rawText = interaction.output_text;
      } catch (err) {
        throw mapGeminiError(err, this.apiKey, this.model);
      }

      if (!rawText || typeof rawText !== 'string') {
        lastRetryHint = 'Response was empty. Return a complete valid JSON object.';
        continue;
      }

      try {
        const parsedJson = extractJsonObject(rawText);
        const validated = aiExplanationOutputSchema.parse(parsedJson);
        const grounded = verifyExplanationGrounding(request, validated);

        if (grounded.criticalFailure) {
          lastRetryHint = `Grounding check failed: ${grounded.criticalReasons.join(' ')} Do not claim fixes were applied and do not invent numeric metrics or savings.`;
          continue;
        }

        const warnings = [...grounded.warnings];
        if (this.deprecationWarning) {
          warnings.unshift(this.deprecationWarning);
        }

        return {
          provider: this.providerId,
          model: this.model,
          usedRuleFallback: false,
          fallbackReason: null,
          modelSubstitutedFrom: this.modelSubstitutedFrom,
          warnings,
          output: grounded.output,
        };
      } catch {
        lastRetryHint =
          'Your previous response failed JSON schema validation. Return ONLY a strictly valid JSON object matching every required field and length constraint.';
      }
    }

    throw new AIProviderError(
      'AI_INVALID_OUTPUT',
      `Gemini returned output that failed validation or grounding checks after ${this.maxParseRetries + 1} attempt(s).`,
      false
    );
  }

  async generateRecommendations(
    request: AIExplanationRequest
  ): Promise<AIRecommendationsResponse> {
    const userPrompt = buildRecommendationsUserPrompt(request);
    let lastRetryHint =
      'Return ONLY a strictly valid JSON object matching the recommendations schema.';

    for (let attempt = 0; attempt <= this.maxParseRetries; attempt += 1) {
      const retryNote = attempt > 0 ? `\n\nYour previous response was rejected. ${lastRetryHint}` : '';

      let rawText: string | null | undefined;
      try {
        const interaction = await withTimeout(
          this.client.interactions.create({
            model: this.model,
            system_instruction: SITEPILOT_RECOMMENDATIONS_SYSTEM_INSTRUCTION,
            input: `${userPrompt}${retryNote}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: AI_RECOMMENDATIONS_JSON_SCHEMA,
            },
            generation_config: {
              max_output_tokens: 2048,
            },
          }),
          this.timeoutMs
        );
        rawText = interaction.output_text;
      } catch (err) {
        throw mapGeminiError(err, this.apiKey, this.model);
      }

      if (!rawText || typeof rawText !== 'string') {
        lastRetryHint = 'Response was empty. Return a complete valid JSON object.';
        continue;
      }

      try {
        const parsedJson = extractJsonObject(rawText);
        const validated = aiRecommendationsOutputSchema.parse(parsedJson);
        const grounded = verifyRecommendationsGrounding(request, validated);

        if (grounded.criticalFailure) {
          lastRetryHint = `Grounding check failed: ${grounded.criticalReasons.join(' ')} Express expected benefits qualitatively without inventing metrics or claiming fixes were applied.`;
          continue;
        }

        const warnings = [...grounded.warnings];
        if (this.deprecationWarning) {
          warnings.unshift(this.deprecationWarning);
        }

        return {
          provider: this.providerId,
          model: this.model,
          usedRuleFallback: false,
          fallbackReason: null,
          modelSubstitutedFrom: this.modelSubstitutedFrom,
          warnings,
          output: grounded.output,
        };
      } catch {
        lastRetryHint =
          'Your previous response failed JSON schema validation. Return ONLY a strictly valid JSON object matching every required field and length constraint.';
      }
    }

    throw new AIProviderError(
      'AI_INVALID_OUTPUT',
      `Gemini returned recommendations that failed validation or grounding checks after ${this.maxParseRetries + 1} attempt(s).`,
      false
    );
  }

  async generateFixProposal(request: AIExplanationRequest): Promise<AIFixProposalResponse> {
    const userPrompt = buildFixProposalUserPrompt(request);
    let lastRetryHint =
      'Return ONLY a strictly valid JSON object matching the fix proposal schema.';

    for (let attempt = 0; attempt <= this.maxParseRetries; attempt += 1) {
      const retryNote = attempt > 0 ? `\n\nYour previous response was rejected. ${lastRetryHint}` : '';

      let rawText: string | null | undefined;
      try {
        const interaction = await withTimeout(
          this.client.interactions.create({
            model: this.model,
            system_instruction: SITEPILOT_FIX_PROPOSAL_SYSTEM_INSTRUCTION,
            input: `${userPrompt}${retryNote}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: AI_FIX_PROPOSAL_JSON_SCHEMA,
            },
            generation_config: {
              max_output_tokens: 2048,
            },
          }),
          this.timeoutMs
        );
        rawText = interaction.output_text;
      } catch (err) {
        throw mapGeminiError(err, this.apiKey, this.model);
      }

      if (!rawText || typeof rawText !== 'string') {
        lastRetryHint = 'Response was empty. Return a complete valid JSON object.';
        continue;
      }

      try {
        const parsedJson = extractJsonObject(rawText);
        const validated = aiFixProposalOutputSchema.parse(parsedJson);
        const grounded = verifyFixProposalGrounding(request, validated);

        if (grounded.criticalFailure) {
          lastRetryHint = `Grounding check failed: ${grounded.criticalReasons.join(' ')} Never claim fixes were applied or invent numeric metrics.`;
          continue;
        }

        const warnings = [...grounded.warnings];
        if (this.deprecationWarning) {
          warnings.unshift(this.deprecationWarning);
        }

        return {
          provider: this.providerId,
          model: this.model,
          usedRuleFallback: false,
          fallbackReason: null,
          modelSubstitutedFrom: this.modelSubstitutedFrom,
          warnings,
          sourceAvailability: grounded.sourceAvailability,
          isIllustrative: grounded.isIllustrative,
          output: grounded.output,
        };
      } catch {
        lastRetryHint =
          'Your previous response failed JSON schema validation. Return ONLY a strictly valid JSON object (proposal_type must be "recommendation" or "code_snippet").';
      }
    }

    throw new AIProviderError(
      'AI_INVALID_OUTPUT',
      `Gemini returned a fix proposal that failed validation or grounding checks after ${this.maxParseRetries + 1} attempt(s).`,
      false
    );
  }
}
