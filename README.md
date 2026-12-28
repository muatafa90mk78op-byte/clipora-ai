# نساعدك يا عزيز (Qasreel)

**الموقع: https://clipora-ai-m6fr.onrender.com**

نساعدك يا عزيز موقع عربي بيقصّ الفيديو الطويل لريلز قصيرة تبدأ بأقوى جملة، وبيعمل مونتاج للفيديو القصير: بيقص السكتات، وبيطلّع إشارات حسب الكلام، وبيكتب الكلام. بدون علامة مائية.
Qasreel cuts long videos you own into short reels that open on the strongest line, and edits short talking videos: silences out, signs that follow the words, captions. No watermark.

تصميم وتطوير: مصطفى محمد فارس أبو معمر

## كيف يعمل / How it works

1. **إنشاء مشروع** — تسجيل الدخول عبر Google، ثم رفع ملف فيديو أو لصق رابط Google Drive / Dropbox، مع **إقرار إلزامي بملكية الحقوق**.
2. **ingest** (العامل) — تنزيل/جلب المصدر ← فحص بـ ffprobe ← استخراج الصوت ← تفريغ نصي (Speech-to-text) على أجزاء مدة كل منها 20 دقيقة.
3. **analyze** — بناء نوافذ مرشّحة على حدود الجُمل ← يقيّمها Claude (`claude-opus-5-5`) بمخرجات منظّمة (structured outputs) ← التحقق من أن التوقيتات مأخوذة فعلاً من المرشّحين ← إزالة التداخل.
4. **render** — تصدير MP4 بنسبة 9:16 / 16:9 / 1:1 / 4:5، مع فحص الجودة (المدة)، وبصمة SHA-256، ورابط تنزيل موقّع لمدة 5 دقائق.

```
apps/api/            Fastify API + Google sign-in + sessions + routes      (app.ts, server.ts)
apps/web/public/     واجهة الويب (JS بدون build)، 6 لغات، RTL للعربية
workers/media-worker BullMQ worker: ingest → analyze → render              (processors.ts)
packages/            i18n، URL validator (SSRF)، config/db/queue/storage
infra/               migrations SQL، migrate.ts، docker-compose
tests/               unit + SSRF + IDOR + integration (Postgres + ffmpeg حقيقيان)
```

## التشغيل المحلي / Local setup

```bash
cp .env.example .env        # ثم املأ القيم
npm install
docker compose -f infra/docker-compose.yml up -d postgres redis minio
npm run migrate
npm run dev:api             # http://localhost:8080
npm run dev:worker          # يحتاج ffmpeg و yt-dlp و TRANSCRIBE_BASE_URL و ANTHROPIC_API_KEY
```

أو كل شيء في Docker: `docker compose -f infra/docker-compose.yml up --build`

**المتغيرات المطلوبة للعامل:**
- `ANTHROPIC_API_KEY` — لترتيب المقاطع عبر Claude.
- `TRANSCRIBE_BASE_URL` — أي خادم يوفّر `POST /audio/transcriptions` بصيغة `verbose_json` (مثلاً خادم faster-whisper مستضاف ذاتياً، أو مزوّد مستضاف).
- `GOOGLE_CLIENT_ID` — لتسجيل الدخول؛ في التطوير يمكن استخدام `DEV_AUTH=true` (مرفوض تلقائياً في الإنتاج).

## الاختبارات / Tests

```bash
npm run typecheck
npm test -- --run                                            # unit + security
TEST_DATABASE_URL=postgres://…/clipora_test npm test -- --run   # + integration (DB مُهيّأة بـ migrate)
```

## الأمان / Security notes

- **SSRF**: قائمة مضيفين مسموح بها، HTTPS فقط، منع userinfo/المنافذ، وفحص DNS ضد جميع النطاقات الخاصة بما فيها `::ffff:10.x` و CGNAT. العامل يعيد التحقق ولا يمرّر لـ yt-dlp إلا الرابط القانوني (canonical) دون shell.
- **IDOR/BOLA**: كل مسار يحمّل المشروع عبر `loadOwnedProject`؛ غير المالك يحصل على 404. مفاتيح idempotency محصورة بالمشروع.
- **الجلسات**: رمز عشوائي 256-bit في cookie ‏`httpOnly` + `SameSite=Lax`؛ يُخزَّن hash فقط. nonce لـ Google في cookie موقّع.
- **CSRF**: رفض أي طلب مُغيِّر بـ `Origin` مختلف عن `APP_ORIGIN`. رؤوس CSP و nosniff و X-Frame-Options.
- **الحقوق**: لا معالجة دون `rights_confirmed`، ويُسجَّل الإقرار في `audit_events`.
- **العامل**: حاوية read-only، ‏`cap_drop: ALL`، ‏tmpfs بـ noexec، ومستخدم غير root.

## ملاحظات / Known limits

- yt-dlp يحلّ DNS بنفسه، لذا لا يمكن تثبيت عناوين IP التي تم التحقق منها؛ قيود المضيفين وإعادة التحقق تقلّل الخطر. يُنصح بتقييد خروج شبكة حاوية العامل.
- تنزيل المحتوى من المنصات يخضع لشروط استخدامها؛ الإقرار بالحقوق مسؤولية المستخدم.
- لا توجد حتى الآن: خطط/فوترة (الجدول `usage_ledger` جاهز)، ترجمات مُدمجة (subtitles) في الفيديو، أو معاينة داخل الصفحة.
