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

export interface VerifyEmailProps {
  userName: string;
  verificationUrl: string;
  logoUrl?: string;
}

export function VerifyEmailEmail(props: VerifyEmailProps) {
  const { userName, verificationUrl, logoUrl = getEmailAssetUrl('manifest-logo.png') } = props;

  return (
    <Html>
      <Head />
      <Preview>Verify your email address to get started with Manifest</Preview>
      <Body style={body}>
        <Container style={container}>
          {/* Logo */}
          <Section style={logoSection}>
            <Img src={logoUrl} alt="Manifest LLM Gateway" width="174" height="32" style={logoImg} />
          </Section>

          {/* Main content */}
          <Section style={card}>
            <Text style={heading}>Verify your email</Text>
            <Text style={paragraph}>
              Hi {userName}, thanks for signing up. Please confirm your email address by clicking
              the button below.
            </Text>

            <Section style={buttonContainer}>
              <Button style={button} href={verificationUrl}>
                Verify email address
              </Button>
            </Section>

            <Text style={hint}>
              If you didn't create an account, you can safely ignore this email.
            </Text>
          </Section>

          {/* Fallback link */}
          <Section style={fallbackSection}>
            <Text style={fallbackText}>
              If the button above doesn't work, copy and paste this link into your browser:
            </Text>
            <Text style={fallbackUrl}>{verificationUrl}</Text>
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
