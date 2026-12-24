import { OAuth2Client } from 'google-auth-library';
import crypto from 'node:crypto';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

export interface VerifiedGoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedNonce: string
): Promise<VerifiedGoogleProfile> {
  // Without an audience the library would accept tokens made for any other site.
  if (!process.env.GOOGLE_CLIENT_ID) throw new Error('GOOGLE_NOT_CONFIGURED');
  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience: process.env.GOOGLE_CLIENT_ID,
  });

  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email) {
    throw new Error('INVALID_GOOGLE_TOKEN_PAYLOAD');
  }

  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('INVALID_GOOGLE_ISSUER');
  }

  if (payload.nonce !== expectedNonce) {
    throw new Error('INVALID_NONCE');
  }

  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    name: payload.name ?? payload.email.split('@')[0],
  };
}

export function createSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return { rawToken, tokenHash };
}
