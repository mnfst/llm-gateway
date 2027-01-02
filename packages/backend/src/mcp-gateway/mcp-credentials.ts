import { BadRequestException } from '@nestjs/common';
import type { McpServerAuthType } from 'manifest-shared';
import {
  decryptWithAny,
  encrypt,
  getDecryptionSecrets,
  getEncryptionSecret,
} from '../common/utils/crypto.util';
import { scrubSecrets } from '../common/utils/secret-scrub';

const MAX_HEADERS = 20;
const MAX_HEADER_VALUE_LENGTH = 8192;
const MAX_ERROR_LENGTH = 300;
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
// Visible ASCII, with spaces and tabs inside: what every HTTP stack accepts.
const HEADER_VALUE_RE = /^[\x21-\x7e]([\t\x20-\x7e]*[\x21-\x7e])?$/;

/** Headers the transport sets itself, and the ones that change how a request is framed. */
const RESERVED_HEADERS = new Set([
  'accept',
  'connection',
  'content-encoding',
  'content-length',
  'content-type',
  'expect',
  'host',
  'keep-alive',
  'last-event-id',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export type UpstreamHeaders = Record<string, string>;

export interface CredentialInput {
  auth_type: McpServerAuthType;
  token?: string;
  headers?: Record<string, unknown>;
}

/** Turns what the user typed into the headers to send upstream. */
export function credentialHeaders(input: CredentialInput): UpstreamHeaders {
  if (input.auth_type === 'none') return {};
  if (input.auth_type === 'bearer') {
    const token = (input.token ?? '').trim();
    if (!token) throw new BadRequestException('Enter the bearer token.');
    assertHeaderValue('Authorization', token);
    return { Authorization: `Bearer ${token}` };
  }
  const entries = Object.entries(input.headers ?? {});
  if (entries.length === 0) throw new BadRequestException('Enter at least one header.');
  if (entries.length > MAX_HEADERS) {
    throw new BadRequestException(`A server takes at most ${MAX_HEADERS} headers.`);
  }
  const headers: UpstreamHeaders = {};
  const seen = new Set<string>();
  for (const [name, value] of entries) {
    const key = name.toLowerCase();
    if (!HEADER_NAME_RE.test(name)) {
      throw new BadRequestException(`"${name}" is not a valid header name.`);
    }
    if (RESERVED_HEADERS.has(key) || key.startsWith('mcp-')) {
      throw new BadRequestException(`The header "${name}" is set by Manifest.`);
    }
    if (seen.has(key)) throw new BadRequestException(`The header "${name}" appears twice.`);
    seen.add(key);
    const trimmed = typeof value === 'string' ? value.trim() : '';
    assertHeaderValue(name, trimmed);
    headers[name] = trimmed;
  }
  return headers;
}

// Never quotes the value: this message goes back to the caller and may be logged.
function assertHeaderValue(name: string, value: string): void {
  if (value.length > MAX_HEADER_VALUE_LENGTH || !HEADER_VALUE_RE.test(value)) {
    throw new BadRequestException(
      `The value of "${name}" must be 1 to ${MAX_HEADER_VALUE_LENGTH} plain characters on one line.`,
    );
  }
}

export function encryptHeaders(headers: UpstreamHeaders): string | null {
  if (Object.keys(headers).length === 0) return null;
  return encrypt(JSON.stringify(headers), getEncryptionSecret());
}

export function decryptHeaders(ciphertext: string | null): UpstreamHeaders {
  if (!ciphertext) return {};
  return JSON.parse(decryptWithAny(ciphertext, getDecryptionSecrets()).plaintext);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Text written by the upstream server, made safe to store and show: the exact
 * credentials Manifest sent are removed first (a server may echo them, and a
 * custom header value has no shape the generic patterns know), then anything
 * that looks like a secret.
 */
export function scrubUpstreamText(text: string, headers: UpstreamHeaders): string {
  let out = text;
  for (const value of Object.values(headers)) {
    for (const secret of [value, value.replace(/^\S+\s+/, '')]) {
      // A very short value is replaced as a whole word only: "a" is in most words.
      const pattern = escapeRegExp(secret);
      out = out.replace(
        new RegExp(secret.length >= 4 ? pattern : `(?<!\\w)${pattern}(?!\\w)`, 'g'),
        '[REDACTED]',
      );
    }
  }
  // An error page may quote the URL it was asked, and a URL can hold a secret.
  out = out.replace(/([?&][^\s=&#"'<>]+=)[^\s&#"'<>]+/g, '$1[REDACTED]');
  const scrubbed = scrubSecrets(out).replace(/\s+/g, ' ').trim();
  return scrubbed.length > MAX_ERROR_LENGTH ? `${scrubbed.slice(0, MAX_ERROR_LENGTH)}…` : scrubbed;
}
