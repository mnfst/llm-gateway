// The components the email templates use, from their own packages. The
// `@react-email/components` barrel also loads Prism, Tailwind and a Markdown
// parser: about a second of CPU and 35 MB for each process that imports it.
export { Body } from '@react-email/body';
export { Button } from '@react-email/button';
export { Container } from '@react-email/container';
export { Head } from '@react-email/head';
export { Hr } from '@react-email/hr';
export { Html } from '@react-email/html';
export { Img } from '@react-email/img';
export { Link } from '@react-email/link';
export { Preview } from '@react-email/preview';
export { Section } from '@react-email/section';
export { Text } from '@react-email/text';
