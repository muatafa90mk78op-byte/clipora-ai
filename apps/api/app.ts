import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Transform, type Readable } from 'node:stream';
import { z } from 'zod';
import { captureError, scrubText } from '../../packages/server-common/monitoring';
import { checkJobAllowed, dailyCounter, limitsFor, minutesUsed, usageOf } from './usageLimits';
import { GUEST_HOURS, adoptGuest, createGuest, guestMay, guestProject, placesLeft, takePlace } from './guestTry';
import { looksLikeMedia, peek } from '../../packages/server-common/mediaSignature';
import { trustedProxy } from '../../packages/server-common/clientAddress';
import { registerPublicPages, renderIndex } from './publicPages';
import { QUEUE_JOIN, QUEUE_TURN } from '../../packages/server-common/queueTurn';
import { planOf, PAID_TIERS, PLAN_PRICES, PLAN_RULES } from '../../packages/server-common/plans';
import { LOCALE_CONFIG, UI_DICTIONARY, type SupportedLocale } from '../../packages/i18n/locales';
import { validateAndResolveMediaUrl } from '../../packages/shared-types/urlValidator';
import { clipCaptions, clipFileBase, youtubeTitle, checkSource, isShortsLink } from '../../packages/shared-types/campaignKit';
import { registerCaptionRoutes } from './routes/captions';
import { registerEditorRoutes } from './routes/editor';
import { registerLogoRoutes } from './routes/logo';
import { registerTranscriptRoutes } from './routes/transcript';
import type { CaptionWriter } from '../../workers/media-worker/captionWriter';
import type { CampaignAnalyzer } from '../../workers/media-worker/campaignAnalyzer';
import { isCampaignId, loadCampaign } from '../../packages/server-common/campaignStore';
import { registerCampaignRoutes } from './routes/campaigns';
import { registerSocialRoutes, type SocialDeps } from './routes/social';
import { CAPTION_LANGUAGES, CAPTION_LANGUAGE_CODES } from '../../packages/shared-types/captionLanguages';
import type { AppConfig } from '../../packages/server-common/config';
import type { VerifiedGoogleProfile } from './authGoogle';
import {
  YOUTUBE_COOKIES_SECRET,
  deleteSecret,
  loadSecret,
  normalizeYoutubeCookies,
  saveSecret,
  secretStatus,
} from '../../packages/server-common/secrets';
import { enqueueProjectJob, type JobQueue, type Queryable } from './jobsService';
import { HttpError, loadOwnedProject } from './projectAccess';
import { GroqAssistant, IMAGE_DATA_URL, decodeImageDataUrl, type AssistantContext, type AssistantReply, type AssistantTurn } from './assistant';
import {
  createAccessCode,
  listAccessCodes,
  redeemAccessCode,
  setAccessCodeExpiry,
  setAccessCodeRevoked,
} from './accessCodes';
import {
  NONCE_COOKIE,
  SESSION_COOKIE,
  createSession,
  resolveSession,
  startTrialIfNew,
  revokeSession,
  upsertUserForIdentity,
  type SessionUser,
} from './sessions';

export interface AppDeps {
  config: AppConfig;
  db: Queryable;
  queue: JobQueue;
  storage: {
    uploadStream(key: string, body: Readable, contentType: string): Promise<void>;
    presignDownload(key: string, filename: string, expiresInSeconds?: number, inline?: boolean, contentType?: string): Promise<string>;
    openStream?(key: string): Promise<Readable>;
    openStretch?: (typeof import('../../packages/server-common/storage'))['openStretch'];
    remove?(key: string): Promise<void>;
  };
  verifyGoogleIdToken(idToken: string, nonce: string): Promise<VerifiedGoogleProfile>;
  validateMediaUrl?: typeof validateAndResolveMediaUrl;
  assistant?: { ask(ctx: AssistantContext, history: AssistantTurn[], imageDataUrl?: string | null): Promise<AssistantReply> };
  /** HTTP client for the social platforms (tests pass a fake). */
  socialFetch?: SocialDeps['fetch'];
  /** Rewrites a reel's hook and explanation (the caption "regenerate" button). */
  captionWriter?: CaptionWriter;
  /** Reads campaign terms and lists the videos in campaign sources. */
  campaignAnalyzer?: CampaignAnalyzer;
  /** Pings the owner's phone (no personal data in the text). Optional: off when no channel is set. */
  notifyOwner?(text: string): Promise<void>;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

const LOCALES = Object.keys(LOCALE_CONFIG) as [SupportedLocale, ...SupportedLocale[]];
const ASPECT_RATIOS = ['9:16', '16:9', '1:1', '4:5'] as const;
const IN_FLIGHT = new Set(['queued', 'validating', 'importing', 'transcribing', 'analyzing', 'rendering', 'quality_checking']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-msvideo', 'video/mpeg']);

/** Sound files are fine where only the words are wanted. */
const ALLOWED_AUDIO_TYPES = new Set(['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/x-flac']);

const SettingsSchema = z
  .object({
    minDuration: z.number().int().min(5).max(180).default(20),
    maxDuration: z.number().int().min(10).max(300).default(60),
    targetCount: z.number().int().min(1).max(20).default(5),
    outputLanguage: z.enum(LOCALES).optional(),
    aspectRatio: z.enum(ASPECT_RATIOS).default('9:16'),
    captions: z.boolean().default(true),
    captionLanguage: z.enum(['original', ...CAPTION_LANGUAGE_CODES]).default('original'),
    captionFont: z.enum(['sans', 'ruqaa', 'kufi', 'amiri', 'bold']).default('sans'),
    captionColor: z.enum(['white', 'black']).default('white'),
    // plain line, the word being said lit up, or one big word at a time
    captionStyle: z.enum(['plain', 'highlight', 'single']).default('plain'),
    framing: z.enum(['blur', 'fill', 'fit', 'split']).default('fill'),
    // Export quality: 720p, Full HD, or 4K where the server is strong enough (otherwise the server's best is used).
    quality: z.enum(['720', '1080', '2160']).default('1080'),
    hookTitle: z.boolean().default(false), // kept for old saved settings; nothing is drawn over the video
    // Campaign Mode: 'none' or the id of one of the user's saved campaigns.
    campaign: z.string().max(40).default('none'),
    osoulyWatermark: z.boolean().optional(), // first campaign version; ignored
    autoExport: z.boolean().default(true),
    // Take long pauses out of the middle of each reel.
    tighten: z.boolean().default(false),
    // The user's own logo on the reel (never ours): off, or the top corner it sits in.
    logo: z.enum(['off', 'tr', 'tl']).default('off'),
    // 'text': only write down what is said (the transcript tool); 'reels': the usual.
    // 'montage': the whole video becomes one edited reel.
    purpose: z.enum(['reels', 'text', 'montage']).default('reels'),
    // Signs beside the speaker and pushes toward the face, on every reel of the project.
    montage: z.boolean().default(false),
    // The professional montage: subscribers only (checked here and again when the reel is made).
    proMontage: z.boolean().default(false),
  })
  .strict()
  .refine((s) => s.maxDuration > s.minDuration, { message: 'maxDuration must exceed minDuration' });

const CreateProjectSchema = z.object({
  title: z.string().trim().min(1).max(200),
  settings: SettingsSchema.optional(),
});

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const idempotencyKeyFrom = (req: FastifyRequest): string => {
  const header = req.headers['idempotency-key'];
  return typeof header === 'string' && header ? header : crypto.randomUUID();
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, db } = deps;
  const validateMediaUrl = deps.validateMediaUrl ?? validateAndResolveMediaUrl;
  const secureCookies = config.NODE_ENV === 'production';

  // Reels and covers open from the private storage, through signed links: it is the only other place pictures and videos come from.
  const store = config.S3_ENDPOINT ? new URL(config.S3_ENDPOINT) : null;
  const storeHost = store ? `${store.protocol}//${config.S3_FORCE_PATH_STYLE ? '' : `${config.S3_BUCKET_PRIVATE}.`}${store.host}` : 'https:';

  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : {
      level: 'info',
      redact: ['req.headers.cookie', 'req.headers.authorization'],
      // Request lines are logged without secrets: OAuth codes, signed-link signatures and e-mails are masked.
      serializers: {
        req: (req: { method: string; url: string; id?: string }) => ({ method: req.method, url: scrubText(req.url.slice(0, 500)), id: req.id }),
      },
    },
    bodyLimit: 64 * 1024,
    // A hop count, not `true`: with `true` the client-controlled left-most X-Forwarded-For entry became req.ip,
    // so every per-IP rate limit could be bypassed by sending a new fake address on each request.
    trustProxy: (address: string, hop: number) => trustedProxy(address, hop, config.TRUST_PROXY_HOPS ?? 1),
  });

  // By the route that answers, not by the address as typed: «/%61pi/…» reaches the same route.
  const isApi = (req: FastifyRequest) => Boolean(req.routeOptions.url?.startsWith('/api/') || req.url.startsWith('/api/'));

  await app.register(cookie, { secret: config.COOKIE_SECRET });
  // Page files (HTML/CSS/JS/fonts) don't count toward the limit: only API calls do, so
  // moving around the site quickly on a phone or tablet never gets a "too many requests" page.
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    allowList: (req) => req.method === 'GET' && !isApi(req),
  });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 } });

  app.decorateRequest('user', null);

  // Security headers + CSRF defence: state-changing requests must come from our own origin.
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (config.NODE_ENV === 'production') reply.header('Strict-Transport-Security', 'max-age=31536000');
    reply.header(
      'Content-Security-Policy',
      `default-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: blob: https://*.googleusercontent.com ${storeHost}; media-src 'self' blob: ${storeHost}`
    );

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== config.APP_ORIGIN) {
        return reply.code(403).send({ error: 'CROSS_ORIGIN_REQUEST_BLOCKED' });
      }
    }
  });
  // After the rate limit, and only for the API: a flood of page requests or refused calls never reaches the database.
  app.addHook('preParsing', async (req) => {
    if (isApi(req)) {
      req.user = await resolveSession(db, req.cookies[SESSION_COOKIE]);
      if (req.user?.guest && !guestMay(req.method, req.routeOptions.url)) throw new HttpError(403, 'SIGN_IN_NEEDED');
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    // An address of the API opened as a page (an old download link): a readable page, not a line of code.
    if (err instanceof HttpError && err.statusCode < 500 && req.method === 'GET' && req.headers['sec-fetch-dest'] === 'document') {
      return err.statusCode === 401 || err.message === 'SIGN_IN_NEEDED' ? reply.redirect('/#/login', 302) : sendIndex(reply.code(err.statusCode));
    }
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'VALIDATION_FAILED', issues: err.issues });
    const known: Record<string, number> = {
      FORBIDDEN_RESOURCE_ACCESS: 404,
      PROJECT_NOT_FOUND: 404,
      INVALID_IDEMPOTENCY_KEY: 400,
      QUEUE_UNAVAILABLE: 503,
    };
    if (err.message in known) return reply.code(known[err.message]).send({ error: err.message });
    // A hidden character the database cannot store (U+0000): the sender's mistake, not ours.
    if (err.code === '22021' || err.code === '22P05') return reply.code(400).send({ error: 'VALIDATION_FAILED' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429 && req.headers['sec-fetch-dest'] === 'document') return reply.code(429).type('text/html; charset=utf-8').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>منتقى</title><p dir="rtl">طلبات كتيرة بوقت قصير. استنى دقيقة وارجع للصفحة.</p><p dir="ltr">Too many requests in a short time. Wait a minute, then go back.</p><p><a href="/">منتقى</a></p>');
    if (status === 429) return reply.code(429).send({ error: err.message === 'TRY_FULL' ? 'TRY_FULL' : 'RATE_LIMITED' });
    if (status && status < 500) return reply.code(status).send({ error: err.code ?? 'BAD_REQUEST' });
    req.log.error({ err: { message: scrubText(err.message), stack: err.stack && scrubText(err.stack) } }, 'request failed');
    captureError(err, { where: 'api', route: req.routeOptions?.url ?? 'unknown', method: req.method });
    return reply.code(500).send({ error: 'INTERNAL_ERROR' });
  });

  /** Signed in, whatever the account's time limit (for /api/me, sign-out and contacting the owner). */
  const requireSignedIn = (req: FastifyRequest): SessionUser => {
    if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED');
    return req.user;
  };
  /** Signed in and not stopped by the owner. After the free days people keep the daily free allowance. */
  const requireUser = (req: FastifyRequest): SessionUser => {
    const user = requireSignedIn(req);
    if (user.accessStopped && !isOwner(user)) throw new HttpError(402, 'TRIAL_ENDED');
    return user;
  };

  const setSessionCookie = (reply: FastifyReply, token: string, hours = config.SESSION_TTL_HOURS) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'lax',
      path: '/',
      maxAge: hours * 3600,
    });

  /** A fresh session for every sign-in; the one this browser had before stops working. */
  const signIn = async (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    await revokeSession(db, req.cookies[SESSION_COOKIE]);
    setSessionCookie(reply, await createSession(db, userId, config.SESSION_TTL_HOURS));
  };

  // ---------- public ----------
  app.get('/api/health', async () => ({ ok: true }));

  // The translations only change with a deploy: an ETag lets browsers reuse their copy (304, no body).
  const i18nBody = JSON.stringify({ locales: LOCALE_CONFIG, captionLanguages: Object.fromEntries(CAPTION_LANGUAGE_CODES.map((c) => [c, CAPTION_LANGUAGES[c].label])), dictionary: UI_DICTIONARY });
  const i18nTag = `"${crypto.createHash('sha256').update(i18nBody).digest('hex').slice(0, 16)}"`;
  // ?lang=xx sends that one language (English fills any gap): a sixth of the size, on the first screen of every visit.
  const i18nOne = new Map(Object.keys(LOCALE_CONFIG).map((l) => {
    const body = JSON.stringify({ ...JSON.parse(i18nBody), dictionary: { [l]: { ...UI_DICTIONARY.en, ...UI_DICTIONARY[l as SupportedLocale] } } });
    return [l, { body, tag: `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}"` }];
  }));
  app.get<{ Querystring: { lang?: string } }>('/api/i18n', async (req, reply) => {
    const one = typeof req.query.lang === 'string' ? i18nOne.get(req.query.lang) : undefined;
    if (one) {
      reply.header('ETag', one.tag).header('Cache-Control', 'public, max-age=300, must-revalidate');
      if (req.headers['if-none-match'] === one.tag) return reply.code(304).send();
      return reply.type('application/json; charset=utf-8').send(one.body);
    }
    reply.header('ETag', i18nTag).header('Cache-Control', 'public, max-age=300, must-revalidate');
    if (req.headers['if-none-match'] === i18nTag) return reply.code(304).send();
    return reply.type('application/json; charset=utf-8').send(i18nBody);
  });

  // ---------- auth ----------
  app.get('/api/auth/config', async (_req, reply) => {
    const nonce = crypto.randomBytes(16).toString('hex');
    reply.setCookie(NONCE_COOKIE, nonce, {
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'strict',
      path: '/api/auth',
      maxAge: 600,
      signed: true,
    });
    return {
      planPrices: PLAN_PRICES, // shown on the first page, before signing in
      planHours: Object.fromEntries(PAID_TIERS.map((p) => [p, PLAN_RULES[p].monthlyMinutes! / 60])),
     
      googleClientId: config.GOOGLE_CLIENT_ID ?? null,
      nonce,
      devAuth: Boolean(config.DEV_AUTH) && config.NODE_ENV !== 'production',
      passwordAuth: Boolean(config.ACCESS_PASSWORD),
      codeAuth: true,
    };
  });

  app.post('/api/auth/google', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { credential } = z.object({ credential: z.string().min(20).max(4096) }).parse(req.body);
    const signed = req.cookies[NONCE_COOKIE] ? req.unsignCookie(req.cookies[NONCE_COOKIE]!) : null;
    if (!signed?.valid || !signed.value) throw new HttpError(400, 'NONCE_MISSING');
    reply.clearCookie(NONCE_COOKIE, { path: '/api/auth' });

    let profile: VerifiedGoogleProfile;
    try {
      profile = await deps.verifyGoogleIdToken(credential, signed.value);
    } catch {
      throw new HttpError(401, 'INVALID_GOOGLE_CREDENTIAL');
    }
    let userId: string;
    try {
      userId = await upsertUserForIdentity(db, {
        provider: 'google',
        subject: profile.sub,
        email: profile.email,
        emailVerified: profile.emailVerified,
        name: profile.name,
      });
    } catch (e) {
      if (e instanceof Error && e.message === 'EMAIL_NOT_VERIFIED') throw new HttpError(403, 'EMAIL_NOT_VERIFIED');
      throw e;
    }
    await startTrialIfNew(db, userId, config.OWNER_EMAIL);
    if (req.user?.guest) await adoptGuest(db, req.user.id, userId);
    await signIn(req, reply, userId);
    await db.query(`INSERT INTO audit_events (actor_id, action, resource_type, resource_id) VALUES ($1, 'LOGIN', 'user', $1)`, [userId]);
    return { ok: true };
  });

  if (config.ACCESS_PASSWORD) {
    const expected = crypto.createHash('sha256').update(config.ACCESS_PASSWORD).digest();
    // Global cap on wrong owner-password guesses, independent of client IP (IP limits alone can be spread over many addresses).
    const PASSWORD_GLOBAL_MAX_FAILURES = 30;
    const PASSWORD_WINDOW_MS = 15 * 60_000;
    const passwordFailures: number[] = [];
    app.post('/api/auth/password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req, reply) => {
      const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
      const now = Date.now();
      while (passwordFailures.length && passwordFailures[0] <= now - PASSWORD_WINDOW_MS) passwordFailures.shift();
      if (passwordFailures.length >= PASSWORD_GLOBAL_MAX_FAILURES) throw new HttpError(429, 'TOO_MANY_ATTEMPTS');
      const given = crypto.createHash('sha256').update(password).digest();
      if (!crypto.timingSafeEqual(given, expected)) {
        passwordFailures.push(now);
        throw new HttpError(401, 'WRONG_PASSWORD');
      }
      const userId = await upsertUserForIdentity(db, {
        provider: 'password',
        subject: config.OWNER_EMAIL,
        email: config.OWNER_EMAIL,
        emailVerified: true,
        name: config.OWNER_EMAIL.split('@')[0],
      });
      await signIn(req, reply, userId);
      return { ok: true };
    });
  }

  // Access codes the owner hands out: each code is its own account, optionally time-limited.
  app.post('/api/auth/code', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const { code } = z.object({ code: z.string().min(4).max(64) }).parse(req.body);
    const userId = await redeemAccessCode(db, code);
    if (!userId) throw new HttpError(401, 'INVALID_ACCESS_CODE');
    if (req.user?.guest) await adoptGuest(db, req.user.id, userId);
    await signIn(req, reply, userId);
    await db.query(`INSERT INTO audit_events (actor_id, action, resource_type, resource_id) VALUES ($1, 'LOGIN', 'user', $1)`, [userId]);
    return { ok: true };
  });

  if (config.DEV_AUTH && config.NODE_ENV !== 'production') {
    app.post('/api/auth/dev', async (req, reply) => {
      const body = z.object({ email: z.string().email(), name: z.string().min(1).max(100) }).parse(req.body);
      const userId = await upsertUserForIdentity(db, {
        provider: 'dev',
        subject: body.email.toLowerCase(),
        email: body.email.toLowerCase(),
        emailVerified: true,
        name: body.name,
      });
      await signIn(req, reply, userId);
      return { ok: true };
    });
  }

  app.post('/api/auth/logout', async (req, reply) => {
    await revokeSession(db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  const isOwner = (user: SessionUser) => user.role === 'admin' || user.email === config.OWNER_EMAIL;
  /** A project may only point at one of its owner's own campaigns. */
  const checkedSettings = async <T extends { campaign?: string; osoulyWatermark?: boolean; proMontage?: boolean }>(user: SessionUser, settings: T): Promise<T> => {
    if (settings.proMontage && !limitsFor(user, isOwner(user), config).proMontage) throw new HttpError(403, 'PRO_MONTAGE_PLAN');
    const { osoulyWatermark: _legacy, ...rest } = settings;
    if (!isCampaignId(rest.campaign)) return { ...rest, campaign: 'none' } as T;
    if (!(await loadCampaign(db, rest.campaign, user.id))) throw new HttpError(404, 'CAMPAIGN_NOT_FOUND');
    return rest as T;
  };
  const requireOwner = (req: FastifyRequest): SessionUser => {
    const user = requireUser(req);
    if (!isOwner(user)) throw new HttpError(403, 'OWNER_ONLY');
    return user;
  };

  /** ?limit=&offset= for every list: 20 at a time by default, never more than `max`. */
  const pageOf = (req: FastifyRequest, max = 50) => {
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(max).default(20), offset: z.coerce.number().int().min(0).max(100_000).default(0) })
      .safeParse(req.query ?? {});
    return q.success ? q.data : { limit: 20, offset: 0 };
  };
  const pageResult = <T>(rows: T[], total: number, page: { limit: number; offset: number }) => ({ total, hasMore: page.offset + rows.length < total });

  /** Throws 429 with a clear reason when the user's plan doesn't allow another job right now. */
  const assertJobAllowed = async (user: SessionUser, projectId: string, idempotencyKey: string, countsAsProcessing: boolean) => {
    const why = await checkJobAllowed(db, user, limitsFor(user, isOwner(user), config), { projectId, idempotencyKey, countsAsProcessing });
    if (why) throw new HttpError(429, why);
  };

  /**
   * One request at a time per person for starting work: without it, many requests sent at the same instant
   * would all be checked before any of them is counted, and pass the plan's limit together.
   */
  const lines = new Map<string, Promise<unknown>>();
  const inTurn = <T>(userId: string, work: () => Promise<T>): Promise<T> => {
    const mine = (lines.get(userId) ?? Promise.resolve()).then(work, work);
    const done = mine.catch(() => {}).finally(() => { if (lines.get(userId) === done) lines.delete(userId); });
    lines.set(userId, done);
    return mine;
  };
  const aiAllowed = dailyCounter();

  // ---------- trying the site without signing in ----------
  const tryRules = () => ({ minutes: PLAN_RULES.guest.maxSourceMinutes, reels: PLAN_RULES.guest.maxReels, maxUploadMb: Math.min(config.GUEST_MAX_UPLOAD_MB, config.MAX_UPLOAD_MB), hours: GUEST_HOURS });
  app.get('/api/try', async (req) => ({
    ...tryRules(),
    projectId: req.user?.guest ? await guestProject(db, req.user.id) : null,
    open: (await placesLeft(db, config.GUEST_DAILY_PLACES)) > 0,
  }));
  // New visitors only: someone who already has a try gets the same one back, however often they start again.
  // Phones of one company often share an address, so the ceiling is above what one home needs.
  app.post('/api/try', { config: { rateLimit: { max: 15, timeWindow: '24 hours', hook: 'preHandler', allowList: (req: FastifyRequest) => Boolean(req.user), errorResponseBuilder: () => Object.assign(new Error('TRY_FULL'), { statusCode: 429, code: 'TRY_FULL' }) } } }, async (req, reply) => {
    const { locale } = z.object({ locale: z.enum(LOCALES).default('ar') }).parse(req.body ?? {});
    if (req.user) {
      if (!req.user.guest) throw new HttpError(409, 'ALREADY_SIGNED_IN');
      return { projectId: await guestProject(db, req.user.id) };
    }
    if ((await placesLeft(db, config.GUEST_DAILY_PLACES)) <= 0) throw new HttpError(429, 'TRY_FULL');
    const id = await createGuest(db, locale);
    if (!id) throw new HttpError(429, 'TRY_FULL');
    setSessionCookie(reply, await createSession(db, id, GUEST_HOURS), GUEST_HOURS);
    return reply.code(201).send({ projectId: await guestProject(db, id) });
  });
  /** A guest adding their video takes one of the day's places first; everyone else passes. */
  const assertPlace = async (user: SessionUser) => {
    if (user.guest && !(await inTurn('guest-places', () => takePlace(db, user.id, config.GUEST_DAILY_PLACES)))) throw new HttpError(429, 'TRY_FULL');
  };

  const FEEDBACK_AFTER_VIDEOS = 3;
  app.get('/api/me', async (req) => {
    const user = requireSignedIn(req);
    const owner = isOwner(user);
    const limits = limitsFor(user, owner, config);
    const usage = owner ? null : await usageOf(db, user.id);
    const limited = !owner && user.accessUntil != null;
    const msLeft = limited ? new Date(user.accessUntil!).getTime() - Date.now() : null;
    // The short survey: asked once, after the person has used the site a while (3 finished videos)
    // or when their free days end, whichever comes first. Never asked of the owner.
    const fb = owner
      ? { given: true, completed: 0 }
      : (
          await db.query(
            `SELECT EXISTS (SELECT 1 FROM trial_feedback WHERE user_id = $1) AS given,
                    (SELECT COUNT(*)::int FROM projects WHERE owner_user_id = $1 AND deleted_at IS NULL AND status = 'completed') AS completed`,
            [user.id]
          )
        ).rows[0];
    const feedbackGiven = Boolean(fb.given);
    const hasLogo = (await db.query(`SELECT 1 FROM brand_logos WHERE user_id = $1`, [user.id])).rows.length > 0;
    return {
      user: {
        ...user,
        isOwner: owner,
        hasLogo,
        planPrices: PLAN_PRICES,
        access: {
          limited,
          ended: limited && msLeft! <= 0,
          stopped: !owner && user.accessStopped,
          until: limited ? user.accessUntil : null,
          daysLeft: limited ? Math.max(0, Math.ceil(msLeft! / 86_400_000)) : null,
          feedbackGiven,
          feedbackDue: !feedbackGiven && ((limited && msLeft! <= 0) || fb.completed >= FEEDBACK_AFTER_VIDEOS),
          extensionRequested: limited
            ? (await db.query(`SELECT EXISTS (SELECT 1 FROM extension_requests WHERE user_id = $1 AND status = 'pending') AS r`, [user.id])).rows[0].r
            : false,
        },
        limits: { ...limits, maxQuality: config.RENDER_MAX_SIDE >= 3840 ? 2160 : config.RENDER_MAX_SIDE >= 1920 ? 1080 : 720, usedToday: usage?.today ?? 0, active: usage?.active ?? 0, nextAt: usage?.nextAt ?? null, minutesUsed: limits.monthlyMinutes == null ? null : await minutesUsed(db, user.id), keepVideoDays: config.SOURCE_RETENTION_DAYS, keepReelDays: limits.plan === 'trial' || limits.plan === 'free' ? config.RENDER_RETENTION_DAYS : config.PAID_RENDER_RETENTION_DAYS },
      },
    };
  });

  // ---------- owner: people who signed in (free trial) ----------
  app.get('/api/admin/users', async (req) => {
    requireOwner(req);
    const page = pageOf(req);
    const res = await db.query(
      `SELECT u.id, u.display_name, u.email, u.created_at, u.access_until, u.plan_tier, u.access_stopped_at, u.trial_started_at,
              (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login,
              (SELECT COUNT(*)::int FROM projects p WHERE p.owner_user_id = u.id AND p.deleted_at IS NULL) AS projects
         FROM users u
        WHERE u.status = 'active' AND EXISTS (SELECT 1 FROM auth_identities i WHERE i.user_id = u.id AND i.provider = 'google')
          AND lower(u.email) <> lower($1)
        ORDER BY u.created_at DESC, u.id LIMIT $2 OFFSET $3`,
      [config.OWNER_EMAIL, page.limit, page.offset]
    );
    const total = (await db.query(
      `SELECT COUNT(*)::int AS n FROM users u
        WHERE u.status = 'active' AND EXISTS (SELECT 1 FROM auth_identities i WHERE i.user_id = u.id AND i.provider = 'google')
          AND lower(u.email) <> lower($1)`,
      [config.OWNER_EMAIL]
    )).rows[0].n;
    return {
      ...pageResult(res.rows, total, page),
      users: res.rows.map((r) => ({
        id: r.id,
        name: r.display_name,
        email: r.email,
        createdAt: new Date(r.created_at).toISOString(),
        lastLogin: r.last_login ? new Date(r.last_login).toISOString() : null,
        projects: r.projects,
        accessUntil: r.access_until ? new Date(r.access_until).toISOString() : null,
        status: r.access_stopped_at ? 'ended' : { full: 'unlimited' }[planOf({ accessUntil: r.access_until, planTier: r.plan_tier }) as string] ?? planOf({ accessUntil: r.access_until, planTier: r.plan_tier }),
      })),
    };
  });

  /** Renew (+N days from now, or from the current end if later), remove the limit, or stop now. */
  app.patch<{ Params: { userId: string } }>('/api/admin/users/:userId', async (req) => {
    const owner = requireOwner(req);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) throw new HttpError(404, 'USER_NOT_FOUND');
    const body = z
      .discriminatedUnion('action', [
        z.object({ action: z.literal('extend'), days: z.number().int().min(1).max(365) }),
        z.object({ action: z.literal('subscribe'), tier: z.enum(PAID_TIERS), days: z.number().int().min(1).max(366) }),
        z.object({ action: z.literal('unlimited') }),
        z.object({ action: z.literal('stop') }),
      ])
      .parse(req.body);
    const monthPrice = (col: string) => `(CASE ${col} ${PAID_TIERS.map((p) => `WHEN '${p}' THEN ${PLAN_PRICES[p]}`).join(' ')} END)`;
    const sql =
      body.action === 'extend'
        ? `access_until = GREATEST(COALESCE(access_until, NOW()), NOW()) + make_interval(days => $3), access_stopped_at = NULL, plan_tier = CASE WHEN access_until > NOW() THEN plan_tier END`
        : body.action === 'subscribe'
          ? // Time left on a paid plan is kept: the same length on the same plan, the same value on another one.
            // Renewing a running paid plan adds to it; starting one counts from today, not from the end of the free days.
            `access_until = NOW() + CASE WHEN plan_tier IS NOT NULL AND access_until > NOW() THEN (access_until - NOW()) * (${monthPrice('plan_tier')} / ${PLAN_PRICES[body.tier]}.0) ELSE INTERVAL '0' END + make_interval(days => $3), plan_tier = $4, access_stopped_at = NULL`
          : body.action === 'unlimited'
            ? `access_until = NULL, plan_tier = NULL, access_stopped_at = NULL`
            : `access_until = NOW(), plan_tier = NULL, access_stopped_at = NOW()`;
    const res = await db.query(
      `UPDATE users SET ${sql}, trial_started_at = COALESCE(trial_started_at, NOW()), updated_at = NOW()
        WHERE id = $1 AND lower(email) <> lower($2) RETURNING access_until`,
      body.action === 'extend' ? [req.params.userId, config.OWNER_EMAIL, body.days] : body.action === 'subscribe' ? [req.params.userId, config.OWNER_EMAIL, body.days, body.tier] : [req.params.userId, config.OWNER_EMAIL]
    );
    if (!res.rows[0]) throw new HttpError(404, 'USER_NOT_FOUND');
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
       VALUES ($1, 'USER_ACCESS_UPDATED', 'user', $2, $3::jsonb)`,
      [owner.id, req.params.userId, JSON.stringify(body)]
    );
    return { accessUntil: res.rows[0].access_until ? new Date(res.rows[0].access_until).toISOString() : null };
  });

  // ---------- free days over: ask the owner for more days ----------
  app.post('/api/extension-requests', { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = requireSignedIn(req);
    if (isOwner(user) || user.accessUntil == null) throw new HttpError(409, 'NO_TRIAL');
    const body = z.object({ message: z.string().trim().max(1000).nullable().optional() }).parse(req.body ?? {});
    // One open request per person: asking again only updates the note.
    const res = await db.query(
      `INSERT INTO extension_requests (user_id, message) VALUES ($1, $2)
       ON CONFLICT (user_id) WHERE status = 'pending' DO UPDATE SET message = COALESCE(EXCLUDED.message, extension_requests.message)
       RETURNING id, (xmax = 0) AS created`,
      [user.id, body.message || null]
    );
    if (res.rows[0].created) deps.notifyOwner?.('منتقى: طلب تمديد جديد للفترة المجانية').catch(() => {});
    return reply.code(201).send({ ok: true });
  });

  app.get('/api/admin/extension-requests', async (req) => {
    requireOwner(req);
    const res = await db.query(
      `SELECT r.id, r.message, r.created_at, u.id AS user_id, u.display_name, u.email, u.access_until,
              (SELECT COUNT(*)::int FROM projects p WHERE p.owner_user_id = u.id AND p.deleted_at IS NULL) AS projects,
              f.rating, f.wants_continue
         FROM extension_requests r JOIN users u ON u.id = r.user_id
         LEFT JOIN trial_feedback f ON f.user_id = u.id
        WHERE r.status = 'pending' ORDER BY r.created_at ASC LIMIT 100`
    );
    return { requests: res.rows, notify: Boolean(deps.notifyOwner) };
  });

  /** Owner-only: send one test ping to the phone, so the setup can be checked end to end. */
  app.post('/api/admin/notify-test', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    requireOwner(req);
    if (!deps.notifyOwner) throw new HttpError(409, 'NOTIFY_NOT_SET');
    try { await deps.notifyOwner('منتقى: تجربة إشعار، كل إشي شغّال ✅'); }
    catch (e) { req.log.warn({ err: e }, 'owner notification test failed'); throw new HttpError(502, 'NOTIFY_FAILED'); }
    return { ok: true };
  });

  /** Approve with N days (from now, or from the current end if later), or decline. */
  app.patch<{ Params: { requestId: string } }>('/api/admin/extension-requests/:requestId', async (req) => {
    const owner = requireOwner(req);
    const id = z.string().uuid().parse(req.params.requestId);
    const body = z.discriminatedUnion('action', [
      z.object({ action: z.literal('approve'), days: z.number().int().min(1).max(365) }),
      z.object({ action: z.literal('decline') }),
    ]).parse(req.body);
    // One statement: the request is closed and the days are added together, or neither happens.
    const approve = body.action === 'approve';
    const res = await db.query(
      `WITH r AS (
         UPDATE extension_requests SET status = $2, days = $3, resolved_at = NOW()
          WHERE id = $1 AND status = 'pending' RETURNING user_id
       ), u AS (
         UPDATE users SET access_until = GREATEST(COALESCE(access_until, NOW()), NOW()) + make_interval(days => $3), access_stopped_at = NULL, plan_tier = CASE WHEN access_until > NOW() THEN plan_tier END, updated_at = NOW()
           FROM r WHERE users.id = r.user_id AND $2 = 'approved' AND lower(users.email) <> lower($4)
         RETURNING users.access_until
       )
       SELECT r.user_id, (SELECT access_until FROM u) AS access_until FROM r`,
      [id, approve ? 'approved' : 'declined', approve ? body.days : null, config.OWNER_EMAIL]
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, 'REQUEST_NOT_FOUND');
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
       VALUES ($1, 'EXTENSION_REQUEST_RESOLVED', 'user', $2, $3::jsonb)`,
      [owner.id, row.user_id, JSON.stringify(body)]
    );
    return { accessUntil: row.access_until ? new Date(row.access_until).toISOString() : null };
  });

  // ---------- owner: access codes ----------
  const ExpirySchema = z.union([z.null(), z.string().datetime({ offset: true })]);

  app.get('/api/admin/codes', async (req) => {
    requireOwner(req);
    const page = pageOf(req);
    const codes = await listAccessCodes(db, config.COOKIE_SECRET, page);
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM access_codes`)).rows[0].n;
    return { codes, ...pageResult(codes, total, page) };
  });

  app.post('/api/admin/codes', async (req, reply) => {
    const owner = requireOwner(req);
    const body = z.object({ label: z.string().trim().min(1).max(100), expiresAt: ExpirySchema.default(null) }).parse(req.body);
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) throw new HttpError(400, 'EXPIRY_IN_PAST');
    const header = req.headers['idempotency-key'];
    const idempotencyKey = typeof header === 'string' && /^[A-Za-z0-9_.:-]{8,128}$/.test(header) ? header : null;
    const created = await createAccessCode(db, config.COOKIE_SECRET, { label: body.label, expiresAt, createdBy: owner.id, idempotencyKey });
    if (created.deduplicated) return reply.code(200).send({ id: created.id, code: created.code });
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id) VALUES ($1, 'ACCESS_CODE_CREATED', 'access_code', $2)`,
      [owner.id, created.id]
    );
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { codeId: string } }>('/api/admin/codes/:codeId', async (req) => {
    const owner = requireOwner(req);
    const id = z.string().uuid().parse(req.params.codeId);
    const body = z.object({ revoked: z.boolean().optional(), expiresAt: ExpirySchema.optional() }).parse(req.body);
    let found = true;
    if (body.revoked !== undefined) found = await setAccessCodeRevoked(db, id, body.revoked);
    if (found && body.expiresAt !== undefined) found = await setAccessCodeExpiry(db, id, body.expiresAt ? new Date(body.expiresAt) : null);
    if (!found) throw new HttpError(404, 'NOT_FOUND');
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
       VALUES ($1, 'ACCESS_CODE_UPDATED', 'access_code', $2, $3::jsonb)`,
      [owner.id, id, JSON.stringify(body)]
    );
    return { ok: true };
  });

  // ---------- owner settings: YouTube cookies (encrypted at rest, never returned) ----------
  app.get('/api/admin/youtube-cookies', async (req) => {
    requireOwner(req);
    return secretStatus(db, YOUTUBE_COOKIES_SECRET);
  });

  app.put('/api/admin/youtube-cookies', { bodyLimit: 512 * 1024 }, async (req) => {
    const user = requireOwner(req);
    const { cookies } = z.object({ cookies: z.string().min(20).max(400_000) }).parse(req.body);
    let normalized: string;
    try {
      normalized = normalizeYoutubeCookies(cookies);
    } catch {
      throw new HttpError(400, 'COOKIES_INVALID');
    }
    await saveSecret(db, config.COOKIE_SECRET, YOUTUBE_COOKIES_SECRET, normalized);
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type) VALUES ($1, 'YOUTUBE_COOKIES_UPDATED', 'app_secret')`,
      [user.id]
    );
    return secretStatus(db, YOUTUBE_COOKIES_SECRET);
  });

  app.delete('/api/admin/youtube-cookies', async (req) => {
    requireOwner(req);
    await deleteSecret(db, YOUTUBE_COOKIES_SECRET);
    return { configured: false, updatedAt: null };
  });

  app.patch('/api/me', async (req) => {
    const user = requireUser(req);
    const { preferredLocale } = z.object({ preferredLocale: z.enum(LOCALES) }).parse(req.body);
    await db.query(`UPDATE users SET preferred_locale = $2, updated_at = NOW() WHERE id = $1`, [user.id, preferredLocale]);
    return { ok: true };
  });

  // ---------- AI assistant + reports to the owner ----------
  const assistant =
    deps.assistant ??
    new GroqAssistant({
      apiKey: config.GROQ_API_KEY,
      baseUrl: config.TRANSCRIBE_BASE_URL,
      model: config.ASSISTANT_MODEL,
      fallbackModel: config.ASSISTANT_FALLBACK_MODEL,
    });
  const MAX_IMAGE_CHARS = 4 * 1024 * 1024; // base64 data URL, ~3 MB image
  const ImageField = z.string().max(MAX_IMAGE_CHARS).regex(IMAGE_DATA_URL).nullable().optional();
  const PageField = z.string().trim().max(200).optional();

  app.post(
    '/api/assistant',
    { bodyLimit: MAX_IMAGE_CHARS + 128 * 1024, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (req) => {
      const user = requireUser(req);
      const body = z
        .object({
          messages: z
            .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
            .min(1)
            .max(40),
          image: ImageField,
          page: PageField,
          locale: z.enum(LOCALES).optional(),
        })
        .parse(req.body);
      if (body.messages[body.messages.length - 1].role !== 'user') throw new HttpError(400, 'VALIDATION_FAILED');
      if (!isOwner(user) && !aiAllowed('assistant', user.id, 80)) throw new HttpError(429, 'ASSISTANT_RATE_LIMITED');
      const locale = body.locale ?? (user.preferredLocale as SupportedLocale) ?? 'ar';
      const dict = (UI_DICTIONARY as Record<string, Record<string, string>>)[locale] ?? UI_DICTIONARY.en;
      const projects = await db.query(
        `SELECT p.title, p.status, p.updated_at,
                (SELECT j.progress FROM analysis_jobs j WHERE j.project_id = p.id ORDER BY j.created_at DESC LIMIT 1) AS progress,
                (SELECT j.error_code FROM analysis_jobs j WHERE j.project_id = p.id ORDER BY j.created_at DESC LIMIT 1) AS error_code
           FROM projects p
          WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL
          ORDER BY p.updated_at DESC LIMIT 8`,
        [user.id]
      );
      try {
        return await assistant.ask(
          {
            userName: user.displayName ?? user.email ?? 'user',
            locale,
            page: body.page,
            maxSourceMinutes: config.MAX_SOURCE_MINUTES,
            maxUploadMb: config.MAX_UPLOAD_MB,
            projects: projects.rows.map((p) => ({
              title: p.title,
              status: p.status,
              progress: p.progress ?? null,
              errorCode: p.error_code ?? null,
              errorText: p.error_code ? dict[`err_${p.error_code}`] ?? null : null,
              updatedAt: new Date(p.updated_at).toISOString(),
            })),
          },
          body.messages,
          body.image ?? null
        );
      } catch (e) {
        const code = (e as Error).message === 'ASSISTANT_RATE_LIMITED' ? 'ASSISTANT_RATE_LIMITED' : 'ASSISTANT_UNAVAILABLE';
        throw new HttpError(503, code);
      }
    }
  );

  app.post(
    '/api/support/reports',
    { bodyLimit: MAX_IMAGE_CHARS + 64 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const user = requireSignedIn(req);
      const body = z
        .object({
          message: z.string().trim().min(1).max(4000),
          summary: z.string().trim().max(1000).nullable().optional(),
          image: ImageField,
          page: PageField,
        })
        .parse(req.body);
      // Pictures are kept in the database, so one account can't be used to fill it.
      const sent = (await db.query(`SELECT COUNT(*)::int AS n FROM support_reports WHERE user_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`, [user.id])).rows[0].n;
      if (sent >= 10) throw new HttpError(429, 'REPORTS_LIMIT');
      const image = body.image ? decodeImageDataUrl(body.image) : null;
      const res = await db.query(
        `INSERT INTO support_reports (user_id, message, ai_summary, page, screenshot, screenshot_type)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [user.id, body.message, body.summary ?? null, body.page ?? null, image?.bytes ?? null, image?.type ?? null]
      );
      return reply.code(201).send({ id: res.rows[0].id });
    }
  );

  // Someone wants a paid plan. Payment is arranged by the owner, who then switches the plan on in the control panel.
  app.post('/api/subscription-requests', { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = requireSignedIn(req);
    if (isOwner(user)) throw new HttpError(409, 'NO_TRIAL');
    const { plan } = z.object({ plan: z.enum(PAID_TIERS) }).parse(req.body);
    const message = `طلب اشتراك: ${{ starter: 'بداية (Starter)', pro: 'احترافي (Pro)', business: 'أعمال (Business)', agency: 'وكالات (Agency)', company: 'شركات (Company)', max: 'القمة (Max)' }[plan]}، ${PLAN_PRICES[plan]}$ بالشهر`;
    const res = await db.query(
      `INSERT INTO support_reports (user_id, message, page) SELECT $1, $2, '#/plans'
        WHERE NOT EXISTS (SELECT 1 FROM support_reports WHERE user_id = $1 AND message = $2 AND status = 'open') RETURNING id`,
      [user.id, message]
    );
    if (res.rows[0]) deps.notifyOwner?.('منتقى: طلب اشتراك جديد. افتح لوحة التحكم.').catch(() => {});
    return reply.code(201).send({ ok: true });
  });

  // The short survey a free-trial user answers when their week ends (allowed after the trial ended).
  app.post('/api/feedback/trial', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = requireSignedIn(req);
    const body = z
      .object({
        rating: z.number().int().min(1).max(5),
        liked: z.boolean(),
        wantsContinue: z.boolean(),
        comment: z.string().trim().max(2000).nullable().optional(),
      })
      .parse(req.body);
    await db.query(
      `INSERT INTO trial_feedback (user_id, rating, liked, wants_continue, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE
         SET rating = EXCLUDED.rating, liked = EXCLUDED.liked, wants_continue = EXCLUDED.wants_continue,
             comment = EXCLUDED.comment, updated_at = NOW()`,
      [user.id, body.rating, body.liked, body.wantsContinue, body.comment || null]
    );
    return reply.code(201).send({ ok: true });
  });

  app.get('/api/admin/feedback', async (req) => {
    requireOwner(req);
    const page = pageOf(req);
    const res = await db.query(
      `SELECT f.rating, f.liked, f.wants_continue, f.comment, f.updated_at, u.id AS user_id, u.display_name, u.email
         FROM trial_feedback f JOIN users u ON u.id = f.user_id
        ORDER BY f.updated_at DESC, u.id LIMIT $1 OFFSET $2`,
      [page.limit, page.offset]
    );
    const sum = (
      await db.query(
        `SELECT COUNT(*)::int AS n, ROUND(AVG(rating)::numeric, 1)::float AS avg,
                COUNT(*) FILTER (WHERE liked)::int AS liked, COUNT(*) FILTER (WHERE wants_continue)::int AS wants_continue
           FROM trial_feedback`
      )
    ).rows[0];
    return { feedback: res.rows, summary: sum, ...pageResult(res.rows, sum.n, page) };
  });

  app.get('/api/admin/reports', async (req) => {
    requireOwner(req);
    const page = pageOf(req);
    const res = await db.query(
      `SELECT r.id, r.message, r.ai_summary, r.page, r.status, r.created_at, r.resolved_at,
              (r.screenshot IS NOT NULL) AS has_screenshot,
              u.display_name, u.email, ac.label AS code_label
         FROM support_reports r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN access_codes ac ON ac.user_id = r.user_id
        ORDER BY (r.status = 'open') DESC, r.created_at DESC, r.id LIMIT $1 OFFSET $2`,
      [page.limit, page.offset]
    );
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM support_reports`)).rows[0].n;
    return { reports: res.rows, ...pageResult(res.rows, total, page) };
  });

  app.get<{ Params: { reportId: string } }>('/api/admin/reports/:reportId/screenshot', async (req, reply) => {
    requireOwner(req);
    const id = z.string().uuid().parse(req.params.reportId);
    const res = await db.query(`SELECT screenshot, screenshot_type FROM support_reports WHERE id = $1`, [id]);
    const row = res.rows[0];
    if (!row?.screenshot) throw new HttpError(404, 'NOT_FOUND');
    return reply.header('Cache-Control', 'private, max-age=3600').type(row.screenshot_type).send(row.screenshot);
  });

  app.patch<{ Params: { reportId: string } }>('/api/admin/reports/:reportId', async (req) => {
    requireOwner(req);
    const id = z.string().uuid().parse(req.params.reportId);
    const body = z.object({ resolved: z.boolean() }).parse(req.body);
    const res = await db.query(
      `UPDATE support_reports SET status = $2, resolved_at = CASE WHEN $2 = 'resolved' THEN NOW() ELSE NULL END WHERE id = $1 RETURNING id`,
      [id, body.resolved ? 'resolved' : 'open']
    );
    if (!res.rows.length) throw new HttpError(404, 'NOT_FOUND');
    return { ok: true };
  });

  app.get('/api/admin/overview', async (req) => {
    requireOwner(req);
    const res = await db.query(
      `SELECT (SELECT COUNT(*)::int FROM users WHERE NOT is_guest) AS users,
              (SELECT COUNT(*)::int FROM users WHERE is_guest AND guest_started_at IS NOT NULL) AS guests_today,
              (SELECT COUNT(*)::int FROM users WHERE NOT is_guest AND access_until IS NOT NULL AND access_until > NOW()) AS trial_users,
              (SELECT COUNT(*)::int FROM access_codes WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())) AS active_codes,
              (SELECT COUNT(*)::int FROM projects WHERE deleted_at IS NULL) AS projects,
              (SELECT COUNT(*)::int FROM analysis_jobs WHERE status IN ('queued','running')) AS active_jobs,
              (SELECT COUNT(*)::int FROM analysis_jobs WHERE status = 'failed' AND updated_at > NOW() - INTERVAL '24 hours') AS failed_24h,
              (SELECT COUNT(*)::int FROM support_reports WHERE status = 'open') AS open_reports,
              (SELECT COUNT(*)::int FROM extension_requests WHERE status = 'pending') AS pending_extensions`
    );
    return res.rows[0];
  });

  // ---------- projects ----------
  /** The user's projects, 20 at a time, optionally one status group and a title search; plus counts for the dashboard. */
  const PROJECT_GROUPS: Record<string, string> = {
    all: 'TRUE',
    busy: `p.status IN ('queued','validating','importing','transcribing','analyzing','rendering','quality_checking')`,
    completed: `p.status = 'completed'`,
    failed: `p.status = 'failed'`,
    draft: `p.status = 'draft'`,
  };
  app.get('/api/projects', async (req) => {
    const user = requireUser(req);
    const page = pageOf(req);
    const q = z.object({ status: z.enum(['all', 'busy', 'completed', 'failed', 'draft']).default('all'), q: z.string().trim().max(100).default(''), purpose: z.enum(['', 'text']).default('') })
      .safeParse(req.query ?? {});
    const { status, q: search, purpose } = q.success ? q.data : { status: 'all' as const, q: '', purpose: '' as const };
    // Keyset cursor ("after this project"): stays fast however far the list is scrolled.
    const cur = z.object({ cursor: z.string().max(200).optional() }).safeParse(req.query ?? {});
    let after: [string, string] | null = null;
    if (cur.success && cur.data.cursor) {
      const [ts, cid] = Buffer.from(cur.data.cursor, 'base64url').toString('utf8').split('|');
      if (!Number.isNaN(Date.parse(ts ?? '')) && /^[0-9a-f-]{36}$/i.test(cid ?? '')) after = [ts, cid];
    }
    const where = `p.owner_user_id = $1 AND p.deleted_at IS NULL AND ${PROJECT_GROUPS[status]} AND ($2 = '' OR p.title ILIKE '%' || $2 || '%')${purpose ? ` AND p.settings_json->>'purpose' = 'text'` : ''}`;
    const like = search.replace(/[\\%_]/g, (c) => `\\${c}`);
    const [rows, counts] = await Promise.all([
      db.query(
        `SELECT p.id, p.title, p.status, p.created_at, p.updated_at, to_json(p.updated_at)#>>'{}' AS exact_time, COALESCE(p.settings_json->>'purpose', 'reels') AS purpose,
                (SELECT s.duration_seconds::float FROM source_media s WHERE s.project_id = p.id) AS duration,
                (SELECT COUNT(*)::int FROM clip_candidates c WHERE c.project_id = p.id) AS clip_count,
                (SELECT json_build_object('clipId', c.id, 'aspectRatio', a.aspect_ratio)
                   FROM clip_candidates c JOIN rendered_assets a ON a.clip_id = c.id AND a.cover_key IS NOT NULL
                  WHERE c.project_id = p.id ORDER BY c.rank ASC NULLS LAST, (a.aspect_ratio = '9:16') DESC LIMIT 1) AS cover
           FROM projects p WHERE ${where}
            AND ($5::timestamptz IS NULL OR (p.updated_at, p.id) < ($5::timestamptz, $6::uuid))
          ORDER BY p.updated_at DESC, p.id DESC LIMIT $3 OFFSET $4`,
        [user.id, like, page.limit + 1, after ? 0 : page.offset, after?.[0] ?? null, after?.[1] ?? null]
      ),
      db.query(
        `SELECT COUNT(*)::int AS all,
                COUNT(*) FILTER (WHERE ${PROJECT_GROUPS.busy})::int AS busy,
                COUNT(*) FILTER (WHERE ${PROJECT_GROUPS.completed})::int AS completed,
                COUNT(*) FILTER (WHERE ${PROJECT_GROUPS.failed})::int AS failed,
                COUNT(*) FILTER (WHERE ${PROJECT_GROUPS.draft})::int AS draft,
                COUNT(*) FILTER (WHERE ${PROJECT_GROUPS[status]} AND ($2 = '' OR p.title ILIKE '%' || $2 || '%')${purpose ? ` AND p.settings_json->>'purpose' = 'text'` : ''})::int AS matching,
                (SELECT COUNT(*)::int FROM clip_candidates c JOIN projects pp ON pp.id = c.project_id
                  WHERE pp.owner_user_id = $1 AND pp.deleted_at IS NULL) AS clips
           FROM projects p WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL`,
        [user.id, like]
      ),
    ]);
    const { matching, clips, ...groups } = counts.rows[0];
    // One extra row tells whether another page exists.
    // The cursor carries the database's own microseconds: a JS date keeps milliseconds only, and would skip projects saved in the same one.
    const last = rows.rows[page.limit - 1];
    const list = rows.rows.slice(0, page.limit).map(({ exact_time: _, ...p }) => p);
    const nextCursor = rows.rows.length > page.limit && last
      ? Buffer.from(`${last.exact_time}|${last.id}`).toString('base64url')
      : null;
    return { projects: list, counts: groups, totalClips: clips, total: matching, hasMore: nextCursor !== null, nextCursor };
  });

  /** Every reel across the user's own projects, newest project first (the dashboard's "clips found" card). */
  app.get('/api/clips', async (req) => {
    const user = requireUser(req);
    const page = pageOf(req);
    const res = await db.query(
      `SELECT c.id, c.project_id, p.title AS project_title, c.start_time, c.end_time, c.score, c.title, c.hook_text, c.rank,
              COALESCE(json_agg(json_build_object('aspectRatio', a.aspect_ratio, 'resolution', a.resolution, 'cover', a.cover_key IS NOT NULL))
                       FILTER (WHERE a.id IS NOT NULL), '[]') AS renders
         FROM clip_candidates c
         JOIN projects p ON p.id = c.project_id
         LEFT JOIN rendered_assets a ON a.clip_id = c.id
        WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL
        GROUP BY c.id, p.id
        ORDER BY p.updated_at DESC, p.id, c.rank ASC NULLS LAST, c.id
        LIMIT $2 OFFSET $3`,
      [user.id, page.limit, page.offset]
    );
    const totals = (await db.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM rendered_assets a WHERE a.clip_id = c.id))::int AS ready
         FROM clip_candidates c JOIN projects p ON p.id = c.project_id
        WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL`,
      [user.id]
    )).rows[0];
    // The strongest opening the user has, for the dashboard (first page only).
    const best = page.offset ? null : (await db.query(
      `SELECT c.id, c.project_id, c.title, c.hook_text, c.score, (c.score_breakdown->>'hook')::numeric AS hook_score,
              (SELECT a.aspect_ratio FROM rendered_assets a WHERE a.clip_id = c.id AND a.cover_key IS NOT NULL ORDER BY (a.aspect_ratio = '9:16') DESC LIMIT 1) AS cover_aspect
         FROM clip_candidates c JOIN projects p ON p.id = c.project_id
        WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL
        ORDER BY (c.score_breakdown->>'hook')::numeric DESC NULLS LAST, c.score DESC NULLS LAST, c.id LIMIT 1`,
      [user.id]
    )).rows[0] ?? null;
    return { clips: res.rows, best, ready: totals.ready, ...pageResult(res.rows, totals.total, page) };
  });

  app.post('/api/projects', { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = requireUser(req);
    const body = CreateProjectSchema.parse(req.body);
    const settings = await checkedSettings(user, SettingsSchema.parse(body.settings ?? {}));
    const res = await db.query(
      `INSERT INTO projects (owner_user_id, title, settings_json) VALUES ($1, $2, $3::jsonb)
       RETURNING id, title, status, settings_json, created_at`,
      [user.id, body.title, JSON.stringify(settings)]
    );
    return reply.code(201).send({ project: res.rows[0] });
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (req) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const [source, jobs, clips] = await Promise.all([
      db.query(
        `SELECT provider, provider_video_id, source_url, original_filename, duration_seconds, width, height, rights_confirmed, rights_confirmed_at,
                channel_handle, source_title, campaign_check
           FROM source_media WHERE project_id = $1`,
        [project.id]
      ),
      db.query(
        `SELECT id, job_type, status, progress, error_code, payload, created_at, updated_at
           FROM analysis_jobs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [project.id]
      ),
      db.query(
        `SELECT c.id, c.start_time, c.end_time, c.score, c.rationale, c.transcript, c.title, c.description, c.rank, c.score_breakdown, c.hook_text,
                c.caption_hook, c.caption_body, c.caption_variant, c.caption_overrides,
                COALESCE(json_agg(json_build_object('aspectRatio', a.aspect_ratio, 'resolution', a.resolution,
                         'durationSeconds', a.duration_seconds, 'cover', a.cover_key IS NOT NULL, 'notes', a.notes,
                         'stale', c.edited_at IS NOT NULL AND a.created_at < c.edited_at, 'subtitles', COALESCE(jsonb_array_length(a.captions), 0) > 0)) FILTER (WHERE a.id IS NOT NULL), '[]') AS renders
           FROM clip_candidates c LEFT JOIN rendered_assets a ON a.clip_id = c.id
          WHERE c.project_id = $1 GROUP BY c.id ORDER BY c.rank ASC NULLS LAST`,
        [project.id]
      ),
    ]);
    const { owner_user_id: _owner, ...publicProject } = project;
    // Campaign Mode: the campaign's name, the source check, and each reel's ready descriptions.
    const campaign = await loadCampaign(db, project.settings_json?.campaign, user.id);
    const campaignInfo = campaign ? { id: campaign.id, name: campaign.name, check: source.rows[0]?.campaign_check ?? null } : null;
    // Each reel's final description per platform (the user's edit when there is one), checked against the campaign.
    const lang = String(project.settings_json?.outputLanguage ?? 'ar');
    const clipRows = clips.rows.map(({ caption_hook: _h, caption_body: _b, caption_variant: _v, caption_overrides: _o, ...c }) => {
      const cap = clipCaptions(campaign, { ...c, caption_hook: _h, caption_body: _b, caption_variant: _v, caption_overrides: _o }, lang);
      return { ...c, captions: cap.captions, caption_issues: cap.issues, caption_edited: cap.edited, hashtags: cap.hashtags,
        file_base: clipFileBase(c.title), youtube_title: youtubeTitle(c.title ?? '') };
    });
    // While waiting: how many jobs (everyone's) are ahead, so "queued" never looks stuck.
    const waiting = jobs.rows.find((j) => j.status === 'queued');
    const queue = waiting
      ? (
          await db.query(
            `WITH line AS (SELECT j.id, ${QUEUE_TURN} AS turn FROM analysis_jobs j ${QUEUE_JOIN} WHERE j.status = 'queued')
             SELECT (SELECT COUNT(*)::int FROM line WHERE turn < (SELECT turn FROM line WHERE id = $1))
                  + (SELECT COUNT(*)::int FROM analysis_jobs WHERE status = 'running') AS ahead`,
            [waiting.id]
          )
        ).rows[0]
      : null;
    const hasTranscript = (await db.query(`SELECT 1 FROM transcripts WHERE project_id = $1`, [project.id])).rows.length > 0;
    return { hasTranscript, project: publicProject, source: source.rows[0] ?? null, jobs: jobs.rows, clips: clipRows, campaign: campaignInfo, queue };
  });

  app.patch<{ Params: { id: string } }>('/api/projects/:id', async (req) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const body = z.object({ title: z.string().trim().min(1).max(200).optional(), settings: SettingsSchema.optional() }).parse(req.body);
    await db.query(
      `UPDATE projects SET title = COALESCE($2, title), settings_json = COALESCE($3::jsonb, settings_json), updated_at = NOW() WHERE id = $1`,
      [project.id, body.title ?? null, body.settings ? JSON.stringify(await checkedSettings(user, body.settings)) : null]
    );
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (req) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    await db.query(`UPDATE projects SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW() WHERE id = $1`, [project.id]);
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id) VALUES ($1, 'PROJECT_DELETED', 'project', $2)`,
      [user.id, project.id]
    );
    return { ok: true };
  });

  const assertEditable = (project: { status: string }) => {
    if (IN_FLIGHT.has(project.status)) throw new HttpError(409, 'PROJECT_BUSY');
  };

  /** The stored copy of a project's previous video, to delete once a new one replaces it. */
  const previousSourceKey = async (projectId: string): Promise<string | null> =>
    (await db.query(`SELECT storage_key FROM source_media WHERE project_id = $1`, [projectId])).rows[0]?.storage_key ?? null;
  const dropFile = (key: string | null) => {
    if (key) void deps.storage.remove?.(key).catch(() => {});
  };

  /** People sending a file right now. One at a time each: many at once would pass the daily count together and fill the storage. */
  const uploading = new Set<string>();
  /** All of them together: each holds a few pieces in memory. Visitors without an account can never fill every place. */
  const MOST_UPLOADS = 5, MOST_GUEST_UPLOADS = 2;
  let guestsUploading = 0;

  // ---------- source media ----------
  app.post<{ Params: { id: string } }>('/api/projects/:id/source/url', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);
    const body = z.object({ url: z.string().max(2048), rightsConfirmed: z.literal(true) }).parse(req.body);

    // Campaign Mode: Shorts may be refused, and the link is checked against the campaign's allowed sources.
    const campaign = await loadCampaign(db, project.settings_json?.campaign, user.id);
    if (campaign?.block_shorts && isShortsLink(body.url)) throw new HttpError(400, 'CAMPAIGN_SHORTS_NOT_ALLOWED');
    let source;
    try {
      source = await validateMediaUrl(body.url);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : 'INVALID_URL');
    }
    if (!config.PLATFORM_LINKS && ['youtube', 'instagram', 'facebook'].includes(source.provider)) throw new HttpError(400, 'SOURCE_BLOCKED_BY_PLATFORM');
    await assertPlace(user);
    const oldKey = await previousSourceKey(project.id);
    await db.query(
      `INSERT INTO source_media (project_id, provider, provider_video_id, source_url, rights_confirmed, rights_confirmed_at)
       VALUES ($1, $2, $3, $4, TRUE, NOW())
       ON CONFLICT (project_id) DO UPDATE SET provider = EXCLUDED.provider, provider_video_id = EXCLUDED.provider_video_id,
         source_url = EXCLUDED.source_url, storage_key = NULL, original_filename = NULL, size_bytes = NULL,
         duration_seconds = NULL, rights_confirmed = TRUE, rights_confirmed_at = NOW(),
         channel_id = NULL, channel_handle = NULL, source_title = NULL, campaign_check = NULL`,
      [project.id, source.provider, source.videoId, source.canonicalUrl]
    );
    dropFile(oldKey);
    const check = campaign
      ? checkSource(campaign.allowed_sources ?? [], { provider: source.provider, videoId: source.videoId, url: source.canonicalUrl })
      : null;
    if (check) await db.query(`UPDATE source_media SET campaign_check = $2::jsonb WHERE project_id = $1`, [project.id, JSON.stringify(check)]);
    await db.query(`DELETE FROM transcript_chunks WHERE project_id = $1`, [project.id]);
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
       VALUES ($1, 'RIGHTS_CONFIRMED', 'project', $2, $3::jsonb)`,
      [user.id, project.id, JSON.stringify({ provider: source.provider })]
    );
    return { source: { provider: source.provider, videoId: source.videoId, url: source.canonicalUrl }, campaignCheck: check };
  });

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/source/upload',
    { bodyLimit: config.MAX_UPLOAD_MB * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req) => {
      const user = requireUser(req);
      if (uploading.has(user.id)) throw new HttpError(409, 'UPLOAD_RUNNING');
      if (uploading.size >= MOST_UPLOADS || (user.guest && guestsUploading >= MOST_GUEST_UPLOADS)) throw new HttpError(503, 'UPLOADS_BUSY');
      uploading.add(user.id);
      if (user.guest) guestsUploading++;
      try {
        return await receiveUpload(req, user);
      } catch (e) {
        // The person stopped it or lost the connection: nobody is left to answer, and it is not a fault to report.
        if (req.raw.complete === false && req.raw.destroyed) throw new HttpError(499, 'UPLOAD_STOPPED');
        throw e;
      } finally {
        uploading.delete(user.id);
        if (user.guest) guestsUploading--;
      }
    }
  );
  const receiveUpload = async (req: FastifyRequest<{ Params: { id: string } }>, user: SessionUser) => {
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);

    // Per-plan size: refused before any bytes are stored when the browser announces the size,
    // and cut off mid-stream otherwise.
    const limits = limitsFor(user, isOwner(user), config);
    const maxBytes = limits.maxUploadMb * 1024 * 1024;
    // Uploads cost storage even when nothing is made from them: a few times the plan's daily videos, no more.
    if (limits.dailyProcessing != null) {
      const uploads = (await db.query(
        `SELECT COUNT(*)::int AS n FROM audit_events WHERE actor_id = $1 AND action = 'RIGHTS_CONFIRMED' AND redacted_metadata->>'provider' = 'upload' AND created_at > NOW() - INTERVAL '24 hours'`,
        [user.id]
      )).rows[0].n;
      if (uploads >= (user.guest ? 3 : Math.max(5, limits.dailyProcessing * 3))) throw new HttpError(429, 'UPLOADS_LIMIT');
    }
    if (Number(req.headers['content-length'] ?? 0) > maxBytes + 64 * 1024) throw new HttpError(413, 'FILE_TOO_LARGE');
    const file = await req.file({ limits: { fileSize: maxBytes } });
    if (!file) throw new HttpError(400, 'FILE_REQUIRED');
    const rightsField = file.fields.rightsConfirmed as { value?: unknown } | undefined;
    if (rightsField?.value !== 'true') {
      file.file.resume();
      throw new HttpError(400, 'RIGHTS_CONFIRMATION_REQUIRED');
    }
    if (!ALLOWED_VIDEO_TYPES.has(file.mimetype) && !(project.settings_json?.purpose === 'text' && ALLOWED_AUDIO_TYPES.has(file.mimetype))) {
      file.file.resume();
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    // What the file really is, before a byte of it is stored.
    if (!looksLikeMedia(await peek(file.file))) {
      file.file.resume();
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    // Only a real video uses up one of the day's tries.
    await assertPlace(user).catch((e) => { file.file.resume(); throw e; });

    const storageKey = `projects/${project.id}/upload-${crypto.randomUUID()}`;
    let bytes = 0;
    // Count through a Transform: a bare 'data' listener would switch the stream to flowing mode and drop chunks.
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytes += chunk.length;
        cb(null, chunk);
      },
    });
    file.file.on('error', (e) => counter.destroy(e));
    try {
      await deps.storage.uploadStream(storageKey, file.file.pipe(counter), file.mimetype);
    } catch (e) {
      await deps.storage.remove?.(storageKey).catch(() => {}); // the connection broke: keep nothing half-sent
      throw e;
    }
    if (file.file.truncated) {
      await deps.storage.remove?.(storageKey).catch(() => {}); // don't keep the cut-off part
      throw new HttpError(413, 'FILE_TOO_LARGE');
    }

    const oldKey = await previousSourceKey(project.id);
    await db.query(
      `INSERT INTO source_media (project_id, provider, storage_key, original_filename, size_bytes, rights_confirmed, rights_confirmed_at)
       VALUES ($1, 'upload', $2, $3, $4, TRUE, NOW())
       ON CONFLICT (project_id) DO UPDATE SET provider = 'upload', provider_video_id = NULL, source_url = NULL,
         storage_key = EXCLUDED.storage_key, original_filename = EXCLUDED.original_filename, size_bytes = EXCLUDED.size_bytes,
         duration_seconds = NULL, rights_confirmed = TRUE, rights_confirmed_at = NOW(),
         channel_id = NULL, channel_handle = NULL, source_title = NULL, campaign_check = NULL`,
      [project.id, storageKey, file.filename.slice(0, 255), bytes]
    );
    dropFile(oldKey);
    await db.query(`DELETE FROM transcript_chunks WHERE project_id = $1`, [project.id]);
    await db.query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
       VALUES ($1, 'RIGHTS_CONFIRMED', 'project', $2, '{"provider":"upload"}'::jsonb)`,
      [user.id, project.id]
    );
    return { source: { provider: 'upload', filename: file.filename, sizeBytes: bytes } };
  };

  // ---------- processing ----------
  app.post<{ Params: { id: string } }>('/api/projects/:id/process', async (req, reply) => {
    const user = requireUser(req);
    return inTurn(user.id, async () => {
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);
    const src = await db.query(`SELECT rights_confirmed FROM source_media WHERE project_id = $1`, [project.id]);
    if (!src.rows[0]) throw new HttpError(400, 'SOURCE_MISSING');
    if (!src.rows[0].rights_confirmed) throw new HttpError(400, 'RIGHTS_NOT_CONFIRMED');

    const idempotencyKey = idempotencyKeyFrom(req);
    await assertJobAllowed(user, project.id, idempotencyKey, true);
    const result = await enqueueProjectJob(db, deps.queue, {
      projectId: project.id,
      actorUserId: user.id,
      actorRole: user.role,
      jobType: 'ingest',
      idempotencyKey,
    });
    if (!result.deduplicated) await db.query(`UPDATE projects SET status = 'queued', updated_at = NOW() WHERE id = $1`, [project.id]);
    return reply.code(202).send(result);
    });
  });

  /** New reels from the same video: keeps the existing ones and only picks moments not used before. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/more', async (req, reply) => {
    const user = requireUser(req);
    return inTurn(user.id, async () => {
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);
    const { count } = z.object({ count: z.number().int().min(1).max(20).default(5) }).parse(req.body ?? {});
    const tr = await db.query(`SELECT 1 FROM transcripts WHERE project_id = $1`, [project.id]);
    if (!tr.rows[0]) throw new HttpError(400, 'TRANSCRIPT_MISSING');

    const idempotencyKey = idempotencyKeyFrom(req);
    await assertJobAllowed(user, project.id, idempotencyKey, true);
    const result = await enqueueProjectJob(db, deps.queue, {
      projectId: project.id,
      actorUserId: user.id,
      actorRole: user.role,
      jobType: 'analyze',
      idempotencyKey,
      payload: { mode: 'more', count },
    });
    if (!result.deduplicated) await db.query(`UPDATE projects SET status = 'queued', updated_at = NOW() WHERE id = $1`, [project.id]);
    return reply.code(202).send(result);
    });
  });

  app.post<{ Params: { id: string; clipId: string } }>('/api/projects/:id/clips/:clipId/render', async (req, reply) => {
    const user = requireUser(req);
    return inTurn(user.id, async () => {
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);
    const { aspectRatio } = z.object({ aspectRatio: z.enum(ASPECT_RATIOS) }).parse(req.body);
    if (!isUuid(req.params.clipId)) throw new HttpError(404, 'CLIP_NOT_FOUND');
    const clip = await db.query(`SELECT id FROM clip_candidates WHERE id = $1 AND project_id = $2`, [req.params.clipId, project.id]);
    if (!clip.rows[0]) throw new HttpError(404, 'CLIP_NOT_FOUND');

    const idempotencyKey = idempotencyKeyFrom(req);
    await assertJobAllowed(user, project.id, idempotencyKey, false);
    const result = await enqueueProjectJob(db, deps.queue, {
      projectId: project.id,
      actorUserId: user.id,
      actorRole: user.role,
      jobType: 'render',
      idempotencyKey,
      payload: { clipId: clip.rows[0].id, aspectRatio },
    });
    if (!result.deduplicated) await db.query(`UPDATE projects SET status = 'queued', updated_at = NOW() WHERE id = $1`, [project.id]);
    return reply.code(202).send(result);
    });
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/render-all', async (req, reply) => {
    const user = requireUser(req);
    return inTurn(user.id, async () => {
    const project = await loadOwnedProject(db, req.params.id, user);
    assertEditable(project);
    const { aspectRatio } = z.object({ aspectRatio: z.enum(ASPECT_RATIOS) }).parse(req.body);
    const clips = await db.query(`SELECT 1 FROM clip_candidates WHERE project_id = $1 LIMIT 1`, [project.id]);
    if (!clips.rows[0]) throw new HttpError(404, 'CLIP_NOT_FOUND');
    const idempotencyKey = idempotencyKeyFrom(req);
    await assertJobAllowed(user, project.id, idempotencyKey, false);
    const result = await enqueueProjectJob(db, deps.queue, {
      projectId: project.id,
      actorUserId: user.id,
      actorRole: user.role,
      jobType: 'render_batch',
      idempotencyKey,
      payload: { aspectRatio },
    });
    if (!result.deduplicated) await db.query(`UPDATE projects SET status = 'queued', updated_at = NOW() WHERE id = $1`, [project.id]);
    return reply.code(202).send(result);
    });
  });

  app.get<{ Params: { id: string; clipId: string }; Querystring: { aspectRatio?: string; inline?: string } }>(
    '/api/projects/:id/clips/:clipId/download',
    async (req, reply) => {
      const user = requireUser(req);
      const project = await loadOwnedProject(db, req.params.id, user);
      const aspectRatio = z.enum(ASPECT_RATIOS).parse(req.query.aspectRatio ?? '9:16');
      if (!isUuid(req.params.clipId)) throw new HttpError(404, 'RENDER_NOT_FOUND');
      const asset = await db.query(
        `SELECT a.storage_key, c.title FROM rendered_assets a JOIN clip_candidates c ON c.id = a.clip_id
          WHERE a.clip_id = $1 AND c.project_id = $2 AND a.aspect_ratio = $3`,
        [req.params.clipId, project.id, aspectRatio]
      );
      if (!asset.rows[0]) throw new HttpError(404, 'RENDER_NOT_FOUND');
      if (req.query.inline === '1') {
        // In-page preview: plays in the browser, not counted as an export.
        const url = await deps.storage.presignDownload(asset.rows[0].storage_key, 'preview.mp4', 3600, true);
        return reply.headers({ 'Cache-Control': 'private, max-age=1800', Vary: 'Cookie' }).redirect(url, 302);
      }
      await db.query(
        `INSERT INTO usage_ledger (user_id, project_id, idempotency_key, metric_type, quantity)
         VALUES ($1, $2, $3, 'export_count', 1)`,
        [user.id, project.id, `export:${crypto.randomUUID()}`]
      );
      const url = await deps.storage.presignDownload(asset.rows[0].storage_key, `${clipFileBase(asset.rows[0].title)}${aspectRatio === '9:16' ? '' : `-${aspectRatio.replace(':', 'x')}`}.mp4`);
      return reply.redirect(url, 302);
    }
  );

  /** The reel's cover (one frame from the reel itself): shown in the page, or downloaded as a JPEG with ?download=1. */
  app.get<{ Params: { id: string; clipId: string }; Querystring: { aspectRatio?: string; download?: string } }>(
    '/api/projects/:id/clips/:clipId/cover',
    async (req, reply) => {
      const user = requireUser(req);
      const project = await loadOwnedProject(db, req.params.id, user);
      const aspectRatio = z.enum(ASPECT_RATIOS).parse(req.query.aspectRatio ?? '9:16');
      if (!isUuid(req.params.clipId)) throw new HttpError(404, 'COVER_NOT_FOUND');
      const asset = await db.query(
        `SELECT a.cover_key, c.title FROM rendered_assets a JOIN clip_candidates c ON c.id = a.clip_id
          WHERE a.clip_id = $1 AND c.project_id = $2 AND a.aspect_ratio = $3 AND a.cover_key IS NOT NULL`,
        [req.params.clipId, project.id, aspectRatio]
      );
      if (!asset.rows[0]) throw new HttpError(404, 'COVER_NOT_FOUND');
      const download = req.query.download === '1';
      const url = await deps.storage.presignDownload(asset.rows[0].cover_key, `${clipFileBase(asset.rows[0].title)}-cover.jpg`,
        download ? 300 : 3600, !download, 'image/jpeg');
      return reply.headers({ 'Cache-Control': download ? 'no-store' : 'private, max-age=1800', Vary: 'Cookie' }).redirect(url, 302);
    }
  );

  // ---------- web app ----------
  const webRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'public');
  // index.html names each script and stylesheet with a content hash (?v=…), so browsers keep those files for a year
  // and fetch new ones the moment a deploy changes them. The page itself is always re-checked.
  const assetVersion = crypto.createHash('sha256');
  for (const f of ['app.js', 'styles.css', 'skins.css', 'theme.js', 'media/explainer.mp4', 'media/explainer.jpg']) assetVersion.update(await fs.readFile(path.join(webRoot, f)).catch(() => Buffer.alloc(0)));
  const version = assetVersion.digest('hex').slice(0, 12);
  const indexSource = (await fs.readFile(path.join(webRoot, 'index.html'), 'utf8'))
    .replace(/(src|href)="\/(app\.js|styles\.css|skins\.css|theme\.js)"/g, `$1="/$2?v=${version}"`);
  // The words of the first screen are in the page itself, so search engines and AI assistants can read it without running the app.
  const site = { origin: config.APP_ORIGIN, google: config.GOOGLE_SITE_VERIFICATION, bing: config.BING_SITE_VERIFICATION };
  const indexFor = { ar: renderIndex(indexSource, 'ar', site), en: renderIndex(indexSource, 'en', site) };
  const sendIndex = (reply: FastifyReply, lang: 'ar' | 'en' = 'ar') => reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(indexFor[lang]);
  await app.register(fastifyStatic, {
    root: webRoot,
    prefix: '/',
    index: false,
    preCompressed: true, // serves the .br / .gz copies made at image build time
    setHeaders: (res, file) => {
      // Long-cache the content-versioned assets: fonts, JS/CSS, and the explainer
      // video and its poster (their URLs carry ?v=<hash>, so a change is a new URL).
      const long = /[\\/]fonts[\\/]/.test(file) || /\.(js|css)$/.test(file) || /[\\/]explainer\.(mp4|jpg)$/.test(file);
      res.header('Cache-Control', long ? 'public, max-age=31536000, immutable' : 'public, max-age=86400');
    },
  });
  app.get('/', (_req, reply) => sendIndex(reply));
  app.get('/index.html', (_req, reply) => sendIndex(reply));
  app.get('/en', (_req, reply) => sendIndex(reply, 'en'));
  registerPublicPages(app, site);
  // Browsers and link previews ask for this address on their own.
  app.get('/favicon.ico', (_req, reply) => reply.header('Cache-Control', 'public, max-age=86400').sendFile('media/brand/icon-48.png'));
  // Privacy policy (Google sign-in requires a public link to it).
  app.get('/privacy', (_req, reply) => reply.header('Cache-Control', 'public, max-age=3600').sendFile('privacy.html'));
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) return sendIndex(reply.code(404));
    return reply.code(404).send({ error: 'NOT_FOUND' });
  });

  // ---------- Campaign Mode: saved campaigns, linked social accounts, publishing ----------
  if (config.DORMANT_FEATURES) registerCampaignRoutes(app, { db, requireUser, aiAllowed, analyzer: deps.campaignAnalyzer });
  registerCaptionRoutes(app, { db, requireUser, aiAllowed, openStream: deps.storage.openStream, captionWriter: deps.captionWriter });
  registerLogoRoutes(app, { db, requireUser });
  if (config.DORMANT_FEATURES) registerTranscriptRoutes(app, { db, queue: deps.queue, requireUser, assertEditable, assertJobAllowed, inTurn, aiAllowed, maxReels: (user) => limitsFor(user, isOwner(user), config).maxReels });
  registerEditorRoutes(app, { db, requireUser, assertEditable, presignDownload: deps.storage.presignDownload, openStretch: deps.storage.openStretch });
  if (config.DORMANT_FEATURES) registerSocialRoutes(app, { db, config, requireUser, fetch: deps.socialFetch, openStream: deps.storage.openStream });

  return app;
}
