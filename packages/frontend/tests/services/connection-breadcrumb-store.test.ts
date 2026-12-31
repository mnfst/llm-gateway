import { describe, expect, it } from 'vitest';
import {
  connectionBreadcrumbBackLabel,
  connectionBreadcrumbBackLink,
  connectionBreadcrumbLabel,
  connectionBreadcrumbName,
  connectionBreadcrumbProviderId,
  setConnectionBreadcrumb,
} from '../../src/services/connection-breadcrumb-store';

describe('connection breadcrumb store', () => {
  it('stores the connection label and optional return link', () => {
    expect(connectionBreadcrumbName()).toBeNull();
    expect(connectionBreadcrumbBackLink()).toBe('/providers');

    setConnectionBreadcrumb('OpenAI Default', '/models?connection=c2');
    expect(connectionBreadcrumbName()).toBe('OpenAI Default');
    expect(connectionBreadcrumbBackLink()).toBe('/models?connection=c2');

    setConnectionBreadcrumb(null);
    expect(connectionBreadcrumbName()).toBeNull();
    expect(connectionBreadcrumbBackLink()).toBe('/models?connection=c2');
  });

  it('stores the provider id, label and back label when provided', () => {
    expect(connectionBreadcrumbProviderId()).toBeNull();
    expect(connectionBreadcrumbLabel()).toBeNull();

    setConnectionBreadcrumb(
      'OpenAI Default',
      '/models?connection=c1',
      'Models',
      'openai',
      'Default',
    );
    expect(connectionBreadcrumbProviderId()).toBe('openai');
    expect(connectionBreadcrumbLabel()).toBe('Default');
    expect(connectionBreadcrumbBackLabel()).toBe('Models');

    // Omitting the optional fields resets id/label to null but keeps the
    // previously set back label.
    setConnectionBreadcrumb('Anthropic');
    expect(connectionBreadcrumbProviderId()).toBeNull();
    expect(connectionBreadcrumbLabel()).toBeNull();
    expect(connectionBreadcrumbBackLabel()).toBe('Models');
  });
});
