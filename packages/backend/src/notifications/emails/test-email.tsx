import { getEmailAssetUrl } from '../../common/utils/dashboard-url';
import * as React from 'react';
import {
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Preview,
  Hr,
  Img,
  Link,
} from '../../common/utils/react-email';
import {
  body,
  container,
  logoSection,
  logoImg,
  card,
  heading,
  divider,
  footer,
  footerNote,
  footerMuted,
  footerLink,
} from './email-styles';

interface TestEmailProps {
  logoUrl?: string;
}

export function TestEmail(props: TestEmailProps = {}) {
  const { logoUrl = getEmailAssetUrl('manifest-logo.png') } = props;
  return (
    <Html>
      <Head />
      <Preview>Your email configuration is working correctly</Preview>
      <Body style={body}>
        <Container style={container}>
          {/* Logo */}
          <Section style={logoSection}>
            <Img src={logoUrl} alt="Manifest LLM Gateway" width="174" height="32" style={logoImg} />
          </Section>

          {/* Main content */}
          <Section style={card}>
            <Section style={badgeContainer}>
              <Text style={successBadge}>Configuration verified</Text>
            </Section>

            <Text style={heading}>Email is working</Text>
            <Text style={paragraph}>
              This is a test email from Manifest. If you're reading this, your email provider
              configuration is working correctly.
            </Text>
            <Text style={paragraph}>
              Notification emails, like threshold alerts, will be delivered to this address.
            </Text>
          </Section>

          {/* Footer */}
          <Hr style={divider} />
          <Section style={footer}>
            <Text style={footerNote}>This is a one-time test email sent from Manifest.</Text>
            <Text style={footerMuted}>
              © 2026 MNFST Inc. All rights reserved.{' '}
              <Link href="https://manifest.build" style={footerLink}>
                manifest.build
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

/* ── Styles ────────────────────────────────────────── */
const badgeContainer: React.CSSProperties = {
  marginBottom: '16px',
};

const successBadge: React.CSSProperties = {
  display: 'inline-block',
  fontSize: '11px',
  fontWeight: 600,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.05em',
  color: '#16a34a',
  backgroundColor: '#f0fdf4',
  padding: '4px 10px',
  borderRadius: '6px',
  margin: 0,
};

const paragraph: React.CSSProperties = {
  fontSize: '15px',
  lineHeight: '1.6',
  color: '#374151',
  margin: '0 0 16px',
};
