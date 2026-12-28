import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('0.0.0.0'),
  // Falls back to the public URL a host provides (Render sets RENDER_EXTERNAL_URL).
  // Proxy hops in front of the app (Render: 1). Only these may set X-Forwarded-For; anything left of them is client-controlled.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  APP_ORIGIN: z.string().url().default(process.env.RENDER_EXTERNAL_URL || 'http://localhost:8080'),
  DATABASE_URL: z.string().min(1).default('postgres://clipora_app:clipora@localhost:5432/clipora_ai'),
  // Optional: kept separate so hosting dashboards can store the password as its own secret.
  DATABASE_PASSWORD: z.string().optional(),
  // 'postgres' needs no Redis (the jobs table is the queue); 'bullmq' uses Redis.
  QUEUE_DRIVER: z.enum(['postgres', 'bullmq']).default('postgres'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  // Run the media worker inside the API process (single-container hosting).
  RUN_WORKER_IN_PROCESS: bool,
  COOKIE_SECRET: z.string().min(32).default('dev-only-cookie-secret-change-me-please-0000'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24 * 14),

  GOOGLE_CLIENT_ID: z.string().optional(),
  DEV_AUTH: bool,
  // Campaigns, linked social accounts and the transcript tool: no page uses them any more, so their addresses stay closed.
  DORMANT_FEATURES: bool,
  // YouTube, Instagram and Facebook refuse our server, so their links are turned away before any work starts. Turn on only with a way that works.
  PLATFORM_LINKS: bool,
  // Owner sign-in with a password (for a private deployment before Google sign-in is set up).
  ACCESS_PASSWORD: z.string().min(12).optional(),
  OWNER_EMAIL: z.string().email().default('owner@clipora.local'),

  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_BUCKET_PRIVATE: z.string().default('clipora-private'),
  S3_FORCE_PATH_STYLE: bool,
  /** Largest single object the storage accepts; bigger files are stored in parts (Supabase free tier: 50 MB). */
  S3_MAX_OBJECT_MB: z.coerce.number().int().min(5).max(5000).default(45),

  /**
   * Phone alerts through the free ntfy app (ntfy.sh): a long random topic name the owner subscribes to.
   * Only a short note is sent ("new extension request"), never names or emails. Leave unset to switch it off.
   */
  NTFY_TOPIC: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
  /** Codes that prove the site is yours to Google Search Console and Bing Webmaster Tools (public by nature). */
  GOOGLE_SITE_VERIFICATION: z.string().regex(/^[\w-]{10,100}$/).optional(),
  BING_SITE_VERIFICATION: z.string().regex(/^[\w-]{10,100}$/).default('E15B2E1F5336712560F97EC73E65146F'),
  /** Error alerts (sentry.io, free plan). Leave unset to switch monitoring off. */
  SENTRY_DSN: z.string().url().optional(),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(2048),
  // Fair use per plan (see apps/api/usageLimits.ts). The owner has no limits.
  TRIAL_MAX_UPLOAD_MB: z.coerce.number().int().positive().default(1024),
  // Trying the site without signing in: how many visitors a day may process a video (0 switches it off), and the largest file.
  GUEST_DAILY_PLACES: z.coerce.number().int().min(0).default(8),
  GUEST_MAX_UPLOAD_MB: z.coerce.number().int().positive().default(300),
  TRIAL_DAILY_PROCESSING: z.coerce.number().int().min(0).default(3),
  FULL_DAILY_PROCESSING: z.coerce.number().int().min(0).default(15),
  MAX_ACTIVE_JOBS_PER_USER: z.coerce.number().int().min(1).default(2),
  // Automatic clean-up: original videos and exported reel files are deleted after these many days.
  /** Originals are the bulk of the storage, so they leave first; finished reels stay for the times below. */
  SOURCE_RETENTION_DAYS: z.coerce.number().int().min(1).default(2),
  /** Free-trial accounts: finished reels are kept this many days. */
  RENDER_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
  /** Subscribers, unlimited accounts and the owner: their reels stay longer. */
  PAID_RENDER_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  MAX_SOURCE_MINUTES: z.coerce.number().positive().default(300),

  // 'groq' (free tier, default) or 'claude' (paid, higher quality).
  CLIP_SCORER: z.enum(['groq', 'claude']).default('groq'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  ASSISTANT_MODEL: z.string().default('qwen/qwen3.8-27b'), // reads screenshots
  ASSISTANT_FALLBACK_MODEL: z.string().default('openai/gpt-oss-120b'),
  TRANSCRIBE_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  TRANSCRIBE_API_KEY: z.string().optional(), // falls back to GROQ_API_KEY
  TRANSCRIBE_MODEL: z.string().default('whisper-large-v3'),
  TRANSCRIBE_FALLBACK_MODELS: z.string().default('whisper-large-v3-turbo'),
  YTDLP_PATH: z.string().default('yt-dlp'),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  // x264 speed/size trade-off; use veryfast or ultrafast on small machines.
  // The largest export this machine may make: 1280 = 720p, 1920 = Full HD, 3840 = 4K (4K needs about 2 GB of memory).
  // Each project picks its own quality up to this.
  RENDER_MAX_SIDE: z.coerce.number().int().min(480).max(3840).default(1920),
  // Linked videos are fetched up to this height while they stay under SOURCE_HD_MAX_MB; bigger ones fall back to 720p.
  SOURCE_MAX_HEIGHT: z.coerce.number().int().min(720).max(2160).default(1080),
  SOURCE_HD_MAX_MB: z.coerce.number().int().min(0).default(300),
  FFMPEG_PRESET: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']).default('medium'),

  // Campaign Mode publishing: each platform is switched on by its developer-app keys (set in the host's dashboard).
  INSTAGRAM_APP_ID: z.string().optional(),
  INSTAGRAM_APP_SECRET: z.string().optional(),
  FACEBOOK_APP_ID: z.string().optional(),
  FACEBOOK_APP_SECRET: z.string().optional(),
  TIKTOK_CLIENT_KEY: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  X_CLIENT_ID: z.string().optional(),
  X_CLIENT_SECRET: z.string().optional(),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v23.0'),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  if (cached) return cached;
  const parsed = EnvSchema.parse(process.env);
  if (parsed.NODE_ENV === 'production') {
    if (parsed.DEV_AUTH) throw new Error('DEV_AUTH must not be enabled in production');
    if (parsed.COOKIE_SECRET.startsWith('dev-only')) throw new Error('COOKIE_SECRET must be set in production');
    if (!parsed.GOOGLE_CLIENT_ID && !parsed.ACCESS_PASSWORD) {
      throw new Error('Set GOOGLE_CLIENT_ID or ACCESS_PASSWORD in production');
    }
  }
  if (parsed.DATABASE_PASSWORD) {
    const url = new URL(parsed.DATABASE_URL);
    url.password = encodeURIComponent(parsed.DATABASE_PASSWORD);
    parsed.DATABASE_URL = url.toString();
  }
  cached = parsed;
  return parsed;
}
