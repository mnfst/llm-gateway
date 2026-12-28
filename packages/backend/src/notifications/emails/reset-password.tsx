import { getEmailAssetUrl } from '../../common/utils/dashboard-url';
import {
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Button,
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
  paragraph,
  buttonContainer,
  button,
  hint,
  fallbackSection,
  fallbackText,
  fallbackUrl,
  divider,
  footer,
  footerMuted,
  footerLink,
} from './email-styles';

export interface ResetPasswordEmailProps {
  userName: string;
  resetUrl: string;
  logoUrl?: string;
}

export function ResetPasswordEmail(props: ResetPasswordEmailProps) {
  const { userName, resetUrl, logoUrl = getEmailAssetUrl('manifest-logo.png') } = props;

  return (
    <Html>
      <Head />
      <Preview>Reset your Manifest password</Preview>
      <Body style={body}>
        <Container style={container}>
          {/* Logo */}
          <Section style={logoSection}>
            <Img src={logoUrl} alt="Manifest LLM Gateway" width="174" height="32" style={logoImg} />
          </Section>

          {/* Main content */}
          <Section style={card}>
            <Text style={heading}>Reset your password</Text>
            <Text style={paragraph}>
              Hi {userName}, we received a request to reset your password. Click the button below to
              choose a new one.
            </Text>

            <Section style={buttonContainer}>
              <Button style={button} href={resetUrl}>
                Reset password
              </Button>
            </Section>

            <Text style={hint}>
              This link expires in 1 hour. If you didn't request a password reset, you can safely
              ignore this email.
            </Text>
          </Section>

          {/* Fallback link */}
          <Section style={fallbackSection}>
            <Text style={fallbackText}>
              If the button above doesn't work, copy and paste this link into your browser:
            </Text>
            <Text style={fallbackUrl}>{resetUrl}</Text>
          </Section>

          {/* Footer */}
          <Hr style={divider} />
          <Section style={footer}>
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
