// backend/src/modules/integrations/google/googleAuth.service.js
// Service for Google OAuth2 connection lifecycle, token persistence, and workspace scoping.

import { google } from 'googleapis';
import prisma from '../../../config/database.js';
import GoogleClientFactory from './googleClient.factory.js';
import { generateOAuthState, verifyOAuthState, encrypt } from '../../../utils/encryption.js';
import { NotFoundError, BadRequestError, ForbiddenError } from '../../../middleware/errorHandler.js';
import logger from '../../../utils/logger.js';
import { env } from '../../../config/environment.js';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
];

const CALLBACK_PATH = '/api/v1/integrations/google/callback';
const cleanOrigin = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

/**
 * The app address Google sign-in should return to: the one it was started
 * from, if it is FRONTEND_URL or listed in PUBLIC_APP_URLS (e.g. a shared
 * public frontend URL). Anything else falls back to FRONTEND_URL, so a sign-in can
 * never be sent to an address you haven't approved.
 */
export function trustedAppOrigin(origin) {
  const allowed = [env.FRONTEND_URL, ...String(env.PUBLIC_APP_URLS || '').split(',')].map(cleanOrigin).filter(Boolean);
  const wanted = cleanOrigin(origin);
  return allowed.includes(wanted) ? wanted : cleanOrigin(env.FRONTEND_URL);
}

/**
 * Where Google sends the browser after "Allow". From localhost this stays
 * GOOGLE_REDIRECT_URI; from a shared address it goes through that address
 * (the dev server forwards /api to the backend), so it works on any device.
 * Each address must be listed under "Authorised redirect URIs" in Google Cloud.
 */
export function redirectUriFor(appOrigin) {
  if (appOrigin === cleanOrigin(env.FRONTEND_URL)) return env.GOOGLE_REDIRECT_URI;
  // A frontend-only host (Vercel) has no /api, so Google returns to PUBLIC_API_URL or local GOOGLE_REDIRECT_URI
  const api = cleanOrigin(env.PUBLIC_API_URL);
  if (/\.vercel\.app$/i.test(new URL(appOrigin).hostname)) {
    return api ? `${api}${CALLBACK_PATH}` : env.GOOGLE_REDIRECT_URI;
  }
  return `${appOrigin}${CALLBACK_PATH}`;
}

/** The app address stored in a sign-in's state, without failing on a bad state. */
export function appOriginFromState(state) {
  try {
    return trustedAppOrigin(verifyOAuthState(state).appOrigin);
  } catch {
    return cleanOrigin(env.FRONTEND_URL);
  }
}

export class GoogleAuthService {
  /**
   * Generate a Google OAuth2 authorization URL with cryptographic HMAC state.
   * @param {string} [requestedOrigin] the app address the user is on
   */
  async generateAuthorizationUrl(workspaceId, user, requestedOrigin) {
    // Verify workspace exists and user is active member
    const membership = await prisma.membership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: user.id,
        },
      },
    });

    const isGlobalSuperAdmin = user.role === 'super_admin' || user.role === 'SUPER_ADMIN';
    if (!membership && !isGlobalSuperAdmin) {
      throw new ForbiddenError('You do not have access to this workspace');
    }

    const appOrigin = trustedAppOrigin(requestedOrigin);
    const oauth2Client = GoogleClientFactory.createOAuth2Client(redirectUriFor(appOrigin));

    // Generate signed HMAC state parameter containing workspaceId, userId and
    // the app address to return to (signed, so it can't be changed on the way)
    const state = generateOAuthState({
      workspaceId,
      userId: user.id,
      appOrigin,
    });

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: true,
      scope: GOOGLE_SCOPES,
      state,
    });

    return { authUrl, state };
  }

  /**
   * Handle the OAuth callback from Google.
   * Exchanges code for tokens, retrieves user profile, encrypts tokens, and stores account.
   */
  async handleCallback(code, state) {
    if (!code) {
      throw new BadRequestError('Missing authorization code from Google.');
    }

    // 1. Validate cryptographic state
    const statePayload = verifyOAuthState(state);
    const { workspaceId, userId } = statePayload;

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
    });
    if (!workspace) {
      throw new NotFoundError('Target workspace not found.');
    }

    // 2. Exchange authorization code for tokens (same redirect address as the start)
    const appOrigin = trustedAppOrigin(statePayload.appOrigin);
    const oauth2Client = GoogleClientFactory.createOAuth2Client(redirectUriFor(appOrigin));
    let tokens;
    try {
      const response = await oauth2Client.getToken(code);
      tokens = response.tokens;
    } catch (tokenErr) {
      logger.error(`Google token exchange error: ${tokenErr.message}`);
      throw new BadRequestError(`Failed to exchange authorization code: ${tokenErr.message}`);
    }

    if (!tokens.access_token) {
      throw new BadRequestError('Google did not return an access token.');
    }

    // 3. Fetch Google User Profile info (email, sub ID, name, avatar)
    oauth2Client.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    let userInfo;
    try {
      const infoRes = await oauth2.userinfo.get();
      userInfo = infoRes.data;
    } catch (infoErr) {
      logger.error(`Failed to fetch Google userinfo: ${infoErr.message}`);
      throw new BadRequestError('Failed to fetch user profile information from Google.');
    }

    // 4. Encrypt credentials at rest
    const accessTokenEnc = encrypt(tokens.access_token);
    const refreshTokenEnc = tokens.refresh_token ? encrypt(tokens.refresh_token) : null;

    // If Google didn't return a refresh_token on re-consent, preserve existing refresh token
    const existingAccount = await prisma.googleAccount.findUnique({
      where: {
        workspaceId_email: {
          workspaceId,
          email: userInfo.email,
        },
      },
    });

    const finalRefreshTokenEnc = refreshTokenEnc || existingAccount?.refreshTokenEnc;
    if (!finalRefreshTokenEnc) {
      throw new BadRequestError(
        'Google did not provide a refresh token. Please re-authorize and ensure consent is granted.'
      );
    }

    const tokenExpiresAt = tokens.expiry_date ? new Date(tokens.expiry_date) : null;
    const grantedScopes = Array.isArray(tokens.scope)
      ? tokens.scope.join(' ')
      : typeof tokens.scope === 'string'
      ? tokens.scope
      : GOOGLE_SCOPES.join(' ');

    // 5. Upsert GoogleAccount record in workspace
    const googleAccount = await prisma.googleAccount.upsert({
      where: {
        workspaceId_email: {
          workspaceId,
          email: userInfo.email,
        },
      },
      update: {
        googleId: userInfo.id,
        displayName: userInfo.name || null,
        avatarUrl: userInfo.picture || null,
        accessTokenEnc,
        refreshTokenEnc: finalRefreshTokenEnc,
        tokenExpiresAt,
        scopes: grantedScopes,
        status: 'CONNECTED',
        lastRefreshedAt: new Date(),
      },
      create: {
        workspaceId,
        googleId: userInfo.id,
        email: userInfo.email,
        displayName: userInfo.name || null,
        avatarUrl: userInfo.picture || null,
        accessTokenEnc,
        refreshTokenEnc: finalRefreshTokenEnc,
        tokenExpiresAt,
        scopes: grantedScopes,
        status: 'CONNECTED',
      },
    });

    // 6. Audit log
    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId,
        action: 'integration.google_connected',
        entityType: 'GoogleAccount',
        entityId: googleAccount.id,
        metadata: {
          email: googleAccount.email,
          googleId: googleAccount.googleId,
        },
      },
    });

    logger.info(`Google account ${googleAccount.email} connected to workspace ${workspaceId} by user ${userId}`);

    return {
      googleAccount: {
        id: googleAccount.id,
        email: googleAccount.email,
        displayName: googleAccount.displayName,
        avatarUrl: googleAccount.avatarUrl,
        status: googleAccount.status,
      },
      workspaceId,
    };
  }

  /**
   * List all connected Google accounts in a workspace (safe metadata only).
   */
  async listAccounts(workspaceId) {
    const accounts = await prisma.googleAccount.findMany({
      where: { workspaceId },
      select: {
        id: true,
        workspaceId: true,
        email: true,
        displayName: true,
        avatarUrl: true,
        status: true,
        tokenExpiresAt: true,
        lastRefreshedAt: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: { integrations: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return accounts.map(acc => ({
      ...acc,
      connectedIntegrationsCount: acc._count.integrations,
      _count: undefined,
    }));
  }

  /**
   * Disconnect a Google account from a workspace.
   */
  async disconnectAccount(workspaceId, accountId, user) {
    const account = await prisma.googleAccount.findFirst({
      where: { id: accountId, workspaceId },
      include: {
        integrations: true,
      },
    });

    if (!account) {
      throw new NotFoundError('Google account not found in this workspace.');
    }

    // Set linked integrations to NOT_CONNECTED
    if (account.integrations.length > 0) {
      await prisma.integrationConnection.updateMany({
        where: { googleAccountId: account.id },
        data: {
          googleAccountId: null,
          status: 'NOT_CONNECTED',
          lastError: 'Google account was disconnected from workspace.',
        },
      });
    }

    // Try revoking token at Google (best effort)
    try {
      const oauth2Client = GoogleClientFactory.createOAuth2Client();
      const accessToken = account.accessTokenEnc ? decrypt(account.accessTokenEnc) : null;
      if (accessToken) {
        await oauth2Client.revokeToken(accessToken);
      }
    } catch (revokeErr) {
      logger.warn(`Could not revoke token with Google servers: ${revokeErr.message}`);
    }

    // Delete or mark status as REVOKED
    await prisma.googleAccount.delete({
      where: { id: account.id },
    });

    // Audit log
    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: user.id,
        action: 'integration.google_disconnected',
        entityType: 'GoogleAccount',
        entityId: account.id,
        metadata: { email: account.email },
      },
    });

    logger.info(`Google account ${account.email} disconnected from workspace ${workspaceId}`);
    return { success: true, message: `Google account ${account.email} disconnected successfully.` };
  }
}

export const googleAuthService = new GoogleAuthService();
export default googleAuthService;
