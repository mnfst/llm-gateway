import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { postJson, withoutTrailingSlash } from './guardrail-http';

/** What Azure AI Content Safety reads in one text, and in the documents of one call. */
export const AZURE_TEXT_MAX_CHARS = 10_000;

const API_VERSION = '2024-09-01';

/** The URL of an operation on the resource of a connection; null when its endpoint is not a web address. */
export function contentSafetyUrl(endpoint: string | undefined, operation: string): string | null {
  let url: URL;
  try {
    url = new URL((endpoint ?? '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const base = `${url.origin}${withoutTrailingSlash(url.pathname)}`;
  return `${base}/contentsafety/${operation}?api-version=${API_VERSION}`;
}

/** One call to a Content Safety operation. Azure reads the key in its own header. */
export async function postToContentSafety(
  args: GuardrailClientArgs,
  operation: string,
  body: unknown,
): Promise<unknown> {
  const url = contentSafetyUrl(args.settings.endpoint, operation);
  if (url === null) throw new GuardrailCheckError('invalid_settings');
  return postJson({
    fetchFn: args.fetchFn,
    url,
    headers: args.apiKey ? { 'Ocp-Apim-Subscription-Key': args.apiKey } : {},
    body,
    signal: args.signal,
  });
}
