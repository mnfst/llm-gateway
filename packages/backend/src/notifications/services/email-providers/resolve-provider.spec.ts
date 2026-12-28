import { createProvider } from './resolve-provider';
import { MailgunProvider } from './mailgun.provider';
import { SendGridProvider } from './sendgrid.provider';
import { ResendProvider } from './resend.provider';

describe('createProvider', () => {
  const baseConfig = { apiKey: 'test-key', domain: 'test.com' };

  it('returns MailgunProvider for mailgun', () => {
    const provider = createProvider({ ...baseConfig, provider: 'mailgun' });
    expect(provider).toBeInstanceOf(MailgunProvider);
  });

  it('returns SendGridProvider for sendgrid', () => {
    const provider = createProvider({ ...baseConfig, provider: 'sendgrid' });
    expect(provider).toBeInstanceOf(SendGridProvider);
  });

  it('returns ResendProvider for resend', () => {
    const provider = createProvider({ ...baseConfig, provider: 'resend' });
    expect(provider).toBeInstanceOf(ResendProvider);
  });

  it('throws for unknown provider', () => {
    expect(() => createProvider({ ...baseConfig, provider: 'unknown' as never })).toThrow(
      'Unknown email provider: unknown',
    );
  });
});
