import 'server-only';

export class PayloadTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Request body exceeds the maximum allowed size of ${maxBytes} bytes.`);
    this.name = 'PayloadTooLargeError';
  }
}

export class InvalidJsonBodyError extends Error {
  constructor(message = 'Request body must be valid UTF-8 JSON.') {
    super(message);
    this.name = 'InvalidJsonBodyError';
  }
}

export const MAX_FIX_API_BODY_BYTES = 16_384;

/**
 * Reads a JSON request body with a real byte limit enforced across streamed and
 * chunked bodies (not merely trusting the Content-Length header).
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = MAX_FIX_API_BODY_BYTES,
  options: { allowEmpty?: boolean } = {}
): Promise<unknown> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  let totalBytes = 0;
  const chunks: Uint8Array[] = [];

  if (request.body) {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new PayloadTooLargeError(maxBytes);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }

  if (totalBytes === 0) {
    if (options.allowEmpty) return {};
    throw new InvalidJsonBodyError('Request body must be valid JSON.');
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    throw new InvalidJsonBodyError('Request body must be valid UTF-8.');
  }

  if (text.trim().length === 0) {
    if (options.allowEmpty) return {};
    throw new InvalidJsonBodyError('Request body must be valid JSON.');
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InvalidJsonBodyError('Request body must be valid JSON.');
  }
}
