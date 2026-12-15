import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  APP_ORIGIN: z.string().url().default('http://localhost:8080'),
  DATABASE_URL: z.string().min(1).default('postgres://clipora_app:clipora@localhost:5432/clipora_ai'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  COOKIE_SECRET: z.string().min(32).default('dev-only-cookie-secret-change-me-please-0000'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24 * 14),

  GOOGLE_CLIENT_ID: z.string().optional(),
  DEV_AUTH: bool,

  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_BUCKET_PRIVATE: z.string().default('clipora-private'),
  S3_FORCE_PATH_STYLE: bool,

  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(2048),
  MAX_SOURCE_MINUTES: z.coerce.number().positive().default(180),

  // 'groq' (free tier, default) or 'claude' (paid, higher quality).
  CLIP_SCORER: z.enum(['groq', 'claude']).default('groq'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  TRANSCRIBE_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  TRANSCRIBE_API_KEY: z.string().optional(), // falls back to GROQ_API_KEY
  TRANSCRIBE_MODEL: z.string().default('whisper-large-v3'),
  YTDLP_PATH: z.string().default('yt-dlp'),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  if (cached) return cached;
  const parsed = EnvSchema.parse(process.env);
  if (parsed.NODE_ENV === 'production') {
    if (parsed.DEV_AUTH) throw new Error('DEV_AUTH must not be enabled in production');
    if (parsed.COOKIE_SECRET.startsWith('dev-only')) throw new Error('COOKIE_SECRET must be set in production');
    if (!parsed.GOOGLE_CLIENT_ID) throw new Error('GOOGLE_CLIENT_ID is required in production');
  }
  cached = parsed;
  return parsed;
}
