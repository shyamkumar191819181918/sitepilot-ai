import { NextResponse } from 'next/server';
import { z } from 'zod';
import { validatePublicWebsiteUrl } from '@/lib/validation/url';

const payloadSchema = z.object({
  url: z.string().max(2048),
});

/**
 * Pure syntax & SSRF-range URL validator endpoint (makes NO outbound requests).
 * DNS resolution and redirect revalidation run inside the Stage 2 scanner worker.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }

  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'INVALID_INPUT', message: 'Provide a URL string to validate.' } },
      { status: 400 }
    );
  }

  const result = validatePublicWebsiteUrl(parsed.data.url);
  return NextResponse.json(result, { status: result.valid ? 200 : 400 });
}
