# مستند جامع معماری، ساختار و جریان‌های کاری `barbershop-server-lite`

این سند مرجع کامل فنی و دامنه (Domain Reference / Engineering Skill Guide) برای سرور **`barbershop-server-lite`** است و تمام لایه‌ها، مدل‌های داده، کلیدهای Redis، متغیرهای محیطی، ماشین‌های حالت، جریان‌های کسب‌وکار، خطاها و اندپوینت‌های API را بر اساس پیاده‌سازی واقعی پروژه پوشش می‌دهد.

---

## ۱. معرفی و پشته فنی (Tech Stack)

| بخش | فناوری / نسخه | کاربرد |
|---|---|---|
| Runtime | Node.js `>= 20.12` (CommonJS) | اجرای سرور و تست‌ها |
| Web Framework | Express `^5.1.0` | API REST (پشتیبانی بومی از خطای async در Express 5) |
| Database | MongoDB + Mongoose `^8.9.0` | ذخیره‌سازی دائمی ۱۲ کالکشن اصلی (`bufferCommands: false`) |
| Cache / Lock / Session | Redis + `ioredis ^5.4.1` | OTP، نشست‌های هش‌شده، قفل توزیع‌شده نوبت/کیف پول/جاب‌ها |
| SMS Provider | Kavenegar (`kavenegar ^1.1.4`) | ارسال پیامک OTP و اعلان‌های مهم (فقط با `SMS_ENABLED=true`) |
| CORS / Cookies / Env | `cors`, `cookie-parser`, `dotenv` | مدیریت کوکی `httpOnly`، CORS با `credentials: true` و پیکربندی |
| Testing | Mocha `^11.7.0` + `node:assert/strict` + `supertest` | تست‌های واحد (`test/unit`) و کامپوننت (`test/component`) |
| Timezone Convention | `Asia/Tehran` (آفست ثابت `UTC+03:30` = `+210` دقیقه) | تمام محاسبات روز کاری، ساعات کاری، اسلات‌ها، مرخصی‌ها و گزارش‌ها |

> **نکته اجرایی (Fallback در محیط‌های بدون دیتابیس):** در `src/db/mongo.js` اگر اتصال به MongoDB برقرار نشود، یک لایه In-Memory Mock کامل روی مدل‌های Mongoose فعال می‌شود و داده‌های پیش‌فرض سرویس‌ها (`اصلاح سر`، `اصلاح ریش`، `اصلاح سر و ریش`، `رنگ مو`، `کوتاهی با ماشین`) seed می‌شوند. این رفتار فقط برای بالا آمدن ایمن محیط توسعه/پیشنمایش است و در Production باید MongoDB و Redis واقعی متصل باشند.

---

## ۲. ساختار پوشه‌ها و معماری ۶ لایه

```text
.
├── package.json
├── .env.example
├── .mocharc.js
├── README.md
├── SYSTEM_ARCHITECTURE.md          # همین سند
├── scripts/
│   ├── createSuperAdmin.js         # ساخت یا ارتقای سوپرادمین اولیه
│   ├── seedServices.js             # ایجاد خدمات پایه
│   └── test.js                     # اجرای جداگانه unit و component
├── src/
│   ├── server.js                   # Entry point: اتصال DB/Redis، listen روی 0.0.0.0، شروع جاب‌ها، Graceful Shutdown
│   ├── app.js                      # پیکربندی Express و زنجیره میان‌افزارها
│   ├── config.js                   # بارگذاری و اعتبارسنجی تمام envها (Object.freeze)
│   ├── constants/
│   │   ├── enums.js                # وضعیت‌های نوبت، پرداخت، لغو، کیف پول، اعلان
│   │   ├── roles.js                # نقش‌ها، اولویت نقش و SYSTEM_ACTOR
│   │   └── time.js                 # ثابت‌های زمانی (TEHRAN_OFFSET_MINUTES، DAY_KEY_PATTERN)
│   ├── data/
│   │   ├── provinces.json          # لیست آفلاین استان‌های ایران
│   │   └── counties.json           # لیست آفلاین شهرهای ایران
│   ├── db/
│   │   ├── mongo.js                # اتصال Mongoose، پاک‌سازی ایندکس‌های قدیمی، fallback موقت
│   │   └── redis.js                # اتصال ioredis و مدیریت خطا/پینگ
│   ├── middlewares/
│   │   ├── requestContext.js       # تولید/اعتبارسنجی x-request-id با AsyncLocalStorage
│   │   ├── requestLogger.js        # لاگ ساخت‌یافته پس از finish (به‌جز /health)
│   │   ├── audit.js                # تزریق متد req.audit(...) روی درخواست
│   │   ├── auth.js                 # authenticate، optionalAuthenticate، requireRole، requireShopAccess
│   │   └── errorHandler.js         # notFoundHandler و تبدیل AppError/MongooseError/11000/JSON به پاسخ استاندارد
│   ├── helpers/
│   │   ├── AppError.js             # کلاس خطای دامنه با statusCode، code، details
│   │   ├── logger.js               # لاگر json/pretty هماهنگ با requestContext
│   │   ├── validate.js             # اعتبارسنجی سخت‌گیرانه string، int، boolean، objectId، slug، dayKey، datetime، oneOf
│   │   ├── mobile.js               # نرمال‌سازی شماره موبایل ایران و تبدیل ارقام فارسی/عربی به انگلیسی
│   │   ├── text.js                 # normalizePersian و escapeRegex
│   │   ├── roles.js                # resolveRoles، primaryRole، isPlatformStaff
│   │   ├── dayRange.js             # تبدیل dayKey به بازه UTC متناظر با روز تهران و بالعکس
│   │   ├── schedule.js             # ساعات کاری هفتگی، تعطیلات، اعتبارسنجی و محاسبه اسلات‌های ۵ دقیقه‌ای
│   │   ├── barberLeave.js          # اعتبارسنجی مرخصی تمام‌روز/ساعتی و بررسی هم‌پوشانی بازه‌ها
│   │   ├── appointmentFlow.js      # ماشین حالت مجاز نوبت، HOLD_STATUSES، activeOverlapFilter، isBlockingAppointment
│   │   ├── estimates.js            # بازمحاسبه estimatedStart/estimatedEnd، تاخیر، noShowDeadline و اضافه‌کاری
│   │   ├── queueStatus.js          # خلاصه صف زنده و زمان انتظار تخمینی آرایشگر (بدون داده شخصی)
│   │   ├── reports.js              # اعتبارسنجی بازه گزارش (حداکثر ۹۰ روز) و تجمیع درآمد/عملکرد
│   │   └── auditEntry.js           # ساخت سند استاندارد auditLogs
│   ├── models/                     # ۱۲ مدل Mongoose
│   │   ├── index.js
│   │   ├── User.js
│   │   ├── Shop.js
│   │   ├── Barber.js
│   │   ├── Service.js
│   │   ├── BarberService.js
│   │   ├── Appointment.js
│   │   ├── AuditLog.js
│   │   ├── WalletTransaction.js
│   │   ├── Notification.js
│   │   ├── Review.js
│   │   ├── BarberLeave.js
│   │   └── Favorite.js
│   ├── services/                   # منطق کسب‌وکار خالص (بدون req/res)
│   │   ├── otp.js
│   │   ├── session.js
│   │   ├── sms.js
│   │   ├── lock.js
│   │   ├── user.js
│   │   ├── shop.js
│   │   ├── barber.js
│   │   ├── service.js
│   │   ├── barberService.js
│   │   ├── barberLeave.js
│   │   ├── appointment.js
│   │   ├── visit.js
│   │   ├── cancellation.js
│   │   ├── blockers.js
│   │   ├── wallet.js
│   │   ├── notification.js
│   │   ├── review.js
│   │   ├── favorite.js
│   │   ├── report.js
│   │   ├── audit.js
│   │   └── locations.js
│   ├── controllers/                # دریافت/اعتبارسنجی ورودی HTTP، فراخوانی سرویس، ثبت req.audit و فرمت view خروجی
│   ├── routes/                     # تعریف مسیرها و ترکیب میان‌افزارهای دسترسی
│   │   ├── index.js
│   │   ├── health.js
│   │   ├── auth.js
│   │   ├── users.js
│   │   ├── shops.js
│   │   ├── services.js
│   │   ├── appointments.js
│   │   ├── wallet.js
│   │   ├── audit.js
│   │   ├── notifications.js
│   │   ├── reviews.js
│   │   ├── favorites.js
│   │   ├── admin.js
│   │   └── locations.js
│   └── jobs/                       # جاب‌های دوره‌ای قفل‌شده با Redis
│       ├── every.js                # scheduler توزیع‌شده با lock:PX/NX و آزادسازی اتمیک Lua
│       ├── index.js                # startJobs / stopJobs
│       ├── expireHolds.js          # هر ۳۰ ثانیه: انقضای نگه‌داشت‌های منقضی‌شده
│       ├── markNoShows.js          # هر ۳۰ ثانیه: ثبت خودکار عدم حضور پس از مهلت ارفاق
│       └── recalcOverruns.js       # هر ۶۰ ثانیه: بازمحاسبه تاخیر نوبت‌های inProgress سرریز‌شده
└── test/
    ├── setup/                      # راه‌اندازی محیط تست unit و component
    ├── helpers/fakes.js            # isolateModules و createFakeRedis
    ├── unit/                       # تست‌های منطق خالص (۷۳ تست)
    └── component/                  # تست‌های یکپارچه سرویس/میان‌افزار/کنترلر (۸۷ تست)
```

### قانون طلایی معماری (جلوگیری از وابستگی حلقوی)
- توابع اشتراکی بدون وابستگی به دیتابیس (مانند `activeOverlapFilter`، `isBlockingAppointment` و `HOLD_STATUSES`) در `src/helpers/appointmentFlow.js` قرار دارند تا بین `services/appointment.js` و `services/blockers.js` و `services/user.js` چرخه `require` به وجود نیاید.
- سرویس‌ها هیچ‌گاه به `req`/`res` دسترسی ندارند و خطاها را فقط با `AppError` پرتاب می‌کنند.

---

## ۳. زنجیره میان‌افزارهای Express (Request Lifecycle)

ترتیب اجرا در `src/app.js`:

1. `app.disable('x-powered-by')` و `app.set('trust proxy', config.trustProxy)`
2. `requestContext` — خواندن یا ساخت `x-request-id` و نگهداری در `AsyncLocalStorage`
3. `requestLogger` — ثبت متد، مسیر، کد وضعیت و مدت‌زمان اجرا در event `finish` (مسیر `/health` لاگ نمی‌شود)
4. `cors({ origin: config.corsOrigin, credentials: true })`
5. `cookieParser()`
6. `express.json({ limit: config.bodyLimit })`
7. `attachAudit` — اضافه کردن `req.audit(...)` برای نوشتن در `auditLogs` همراه با `actor`، `requestId` و `ip`
8. `routes` — تمام مسیرهای `/health` و `/api/*`
9. `notFoundHandler` — تولید `AppError.notFound` برای مسیرهای ناشناخته
10. هندلر خطای اختصاصی آفلاین بودن دیتابیس (بازگرداندن `503` برای درخواست‌های غیراز GET)
11. `errorHandler` — تبدیل خطاها به پاسخ JSON یکپارچه:

```json
{
  "error": {
    "code": "HAS_UPCOMING_APPOINTMENTS",
    "message": "پیام فارسی خوانا برای کاربر",
    "details": {},
    "requestId": "..."
  }
}
```

---

## ۴. متغیرهای محیطی (Environment Variables)

تمام envها در `src/config.js` بررسی و `Object.freeze` می‌شوند. در `production` نبودن `MONGO_URI` یا `REDIS_URL` مانع از بالا آمدن سرور می‌شود.

| متغیر | نوع | پیش‌فرض | توضیح و محدودیت |
|---|---|---|---|
| `NODE_ENV` | enum | `development` | یکی از `development`, `test`, `production` |
| `PORT` | int | `3000` | پورت اجرا (`0..65535`) |
| `MONGO_URI` | string | در dev: `mongodb://127.0.0.1:27017/barbershop-lite` | در `production` الزامی |
| `REDIS_URL` | string | در dev: `redis://127.0.0.1:6379` | در `production` الزامی |
| `LOG_LEVEL` | enum | dev: `debug`, prod: `info`, test: `silent` | `debug`, `info`, `warn`, `error`, `silent` |
| `LOG_FORMAT` | enum | dev: `pretty`, prod/test: `json` | `pretty` یا `json` |
| `TRUST_PROXY` | int | `0` | تعداد لایه reverse proxy (`0..10` — روی Render مقدار `1`) |
| `BODY_LIMIT` | string | `100kb` | سقف حجم بدنه JSON |
| `SHUTDOWN_TIMEOUT_MS` | int | `10000` | مهلت Graceful Shutdown (`>= 1000`) |
| `CORS_ORIGIN` | string | `http://localhost:5173` | آدرس مجاز فرانت‌اند برای کوکی |
| `SESSION_TTL_DAYS` | int | `7` | عمر نشست در Redis (`1..90`) |
| `COOKIE_SAMESITE` | enum | `lax` | `lax`, `strict`, `none` (`none` فقط در `production` با HTTPS) |
| `SMS_ENABLED` | bool string | `false` | فعال‌سازی واقعی کاوه‌نگار فقط با مقدار دقیق `'true'` |
| `KAVENEGAR_API_KEY` | string | — | در صورت `SMS_ENABLED=true` الزامی |
| `SMS_SENDER` | string | — | در صورت `SMS_ENABLED=true` الزامی |
| `DEV_OTP_CODE` | string | `'12345'` | کد ثابت وقتی SMS غیرفعال است |
| `DEPOSIT_PERCENT` | int | `15` | درصد بیعانه از قیمت سرویس (`0..100`) |
| `HOLD_TTL_MINUTES` | int | `10` | مهلت پرداخت بیعانه برای نگه‌داشت نوبت (`1..60`) |
| `NO_SHOW_GRACE_MINUTES` | int | `5` | مهلت ارفاق پس از `max(estimatedStart, notifiedStart)` قبل از عدم حضور خودکار (`1..60`) |
| `DELAY_NOTIFY_THRESHOLD_MINUTES` | int | `10` | حداقل تغییر زمان تخمینی صف برای ثبت اعلان تاخیر (`1..120`) |
| `CUSTOMER_FREE_CANCEL_HOURS` | int | `2` | حداقل فاصله زمانی (ساعت) قبل از شروع نوبت برای بازگشت کامل بیعانه در لغو مشتری (`0..72`) |
| `JOBS_ENABLED` | bool string | `true` (به‌جز `test`) | با مقدار `'false'` جاب‌های پس‌زمینه خاموش می‌شوند |
| `IRAN_LOCATIONS_BASE_URL` | url | `https://iran-locations-api.ir/api/v1/fa` | سرویس بیرونی استان/شهر (با کش ۱۲ ساعته و fallback محلی) |

---

## ۵. کلیدهای Redis و سیاست قفل‌گذاری

| الگوی کلید | TTL | کاربرد |
|---|---|---|
| `otp:code:{mobile}` | `120s` | هش SHA-256 کد ۵ رقمی تایید (کد خام ذخیره نمی‌شود) |
| `otp:tries:{mobile}` | `120s` | شمارنده حدس‌های نادرست (سقف ۵ تلاش) |
| `otp:cooldown:{mobile}` | `60s` | محدودیت ارسال مجدد OTP |
| `session:{sha256(token)}` | `SESSION_TTL_DAYS` | JSON شامل `{ userId, activeRole }` (توکن خام فقط در کوکی `httpOnly` کاربر است) |
| `lock:barber:{barberId}:{YYYY-MM-DD}` | `5000ms` (با ۸ retry) | جلوگیری از Race Condition در رزرو، تغییر وضعیت، لغو، حضور و بازمحاسبه صف |
| `lock:wallet:{userId}` | `5000ms` (با ۸ retry) | اتمیک‌سازی عملیات شارژ، کسر و بازگشت وجه کیف پول |
| `job:lock:{jobName}` | `25s` / `50s` | جلوگیری از اجرای همزمان یک جاب روی چند instance سرور |

---

## ۶. مدل‌های داده MongoDB (۱۲ کالکشن)

1. **`users`**: `mobile` (unique, immutable, `/^09\d{9}$/`)، `name`، `roles[]` (فقط نقش‌های سراسری)، `walletBalance` (`>= 0`, default `0`)، `isActive`.
2. **`shops`**: `name`، `slug` (unique)، `province`، `city`، `address`، `phone`، `workingHours[7]` (روزهای `sat..fri`، `isOpen`، `intervals[{start, end}]`)، `holidays[{date, reason}]`، `priceVisibility` (`loggedInOnly | public`, default `loggedInOnly`)، `ratingAverage` (`0..5`)، `ratingCount`، `isActive`.
3. **`barbers`**: `userId` (immutable)، `shopId` (immutable)، `isOwner`، `isActive`، `displayName`، `ratingAverage`، `ratingCount`. ایندکس یکتای جزئی: یک آرایشگر فعال به ازای هر کاربر، و یک مالک فعال به ازای هر آرایشگاه.
4. **`services`**: کاتالوگ سراسری خدمات (`title` unique، `description`، `isActive`).
5. **`barberServices`**: تعرفه اختصاصی هر آرایشگر (`barberId`, `shopId`, `serviceId` unique ترکیبی، `price >= 0`، `durationMinutes` مضرب ۵ بین `5..480`، `isActive`).
6. **`appointments`**: هسته نوبت‌دهی و صف زنده:
   - ارجاعات: `shopId`, `barberId`, `serviceId`, `customerId` (در walk-in بدون حساب می‌تواند `null` باشد)
   - منبع: `source` (`online | walkIn`), `walkInName`, `walkInMobile`
   - زمان‌ها: `start`, `end`, `estimatedStart`, `estimatedEnd`, `notifiedStart`, `heldUntil`, `arrivedAt`, `startedAt`, `finishedAt`
   - پرچم‌ها و مالی: `noShowHold`, `price`, `finalPrice`, `paidInPerson`, `durationMinutes`, `depositAmount`, `paymentStatus` (`unpaid | paid | failed | refunded`), `paymentMethod` (`none | gateway | wallet`), `paymentRef`, `paidAt`
   - وضعیت: `status` (`held | confirmed | arrived | inProgress | completed | expired | cancelled | noShow` + سازگاری قدیمی با `pendingPayment` و `booked`)
   - زیرسندها: `cancelRequest` (`status`, `reason`, `requestedBy`, `requestedAt`, `respondedBy`, `respondedAt`) و `cancellation` (`by`, `reason`, `at`, `depositRefunded`, `refundAmount`, `refundDestination`)
7. **`walletTransactions`** (دفترکل Immutable): `userId`, `type` (`topup | depositPay | depositRefund | adjustment`), `amount` (`>= 1`), `signedAmount`, `balanceAfter`, `appointmentId`, `description`, `ref`, `createdBy`, `createdAt`.
8. **`auditLogs`** (Append-Only — ویرایش و حذف مسدود شده با Mongoose pre-hooks): `actor` (`userId`, `role`, `shopId`), `action`, `entityType`, `entityId`, `before`, `after`, `meta`, `requestId`, `ip`, `at`.
9. **`notifications`**: `userId`, `type`, `title`, `message`, `appointmentId`, `shopId`, `meta`, `isRead`, `readAt`, `createdAt`.
10. **`reviews`**: `shopId`, `barberId`, `serviceId`, `appointmentId` (unique)، `customerId`, `rating` (`1..5`), `comment`, `reply` (`text`, `repliedBy`, `repliedAt`).
11. **`barberLeaves`**: `shopId`, `barberId`, `date` (`YYYY-MM-DD`), `isFullDay`, `startTime` (`HH:mm | null`), `endTime` (`HH:mm | null`), `reason`, `createdBy`.
12. **`favorites`**: `userId`, `shopId` (unique ترکیبی), `createdAt`.

---

## ۷. سیستم نقش‌ها و کنترل دسترسی (RBAC)

- نقش‌های سیستم: `superAdmin` > `admin` > `shopOwner` > `barber` > `customer` (و `system` برای جاب‌ها در `auditLogs`).
- **نقش‌های پویا**: `barber` و `shopOwner` در `user.roles` ذخیره نمی‌شوند؛ بلکه در هر درخواست از روی رکورد فعال `Barber` در `middlewares/auth.js` (`resolveRoles`) محاسبه می‌شوند.
- **شروع نشست و تغییر نقش**: پس از `verify` همیشه `activeRole` روی `customer` تنظیم می‌شود و کاربر چندنقشی با `PATCH /api/auth/active-role` می‌تواند بین نقش‌های مجاز خود جابه‌جا شود.
- میان‌افزارهای کلیدی:
  - `authenticate`: الزام به نشست معتبر و کاربر فعال (`401`).
  - `optionalAuthenticate`: اگر کوکی معتبر بود `req.auth` تنظیم می‌شود وگرنه بدون خطا ادامه می‌دهد (برای `priceVisibility` و `isFavorite`).
  - `requireRole(...roles)`: بررسی وجود حداقل یکی از نقش‌های مجاز (`403`).
  - `requireShopAccess('shopId')`: ادمین/سوپرادمین همه‌جا؛ مالک/آرایشگر فقط آرایشگاه متصل به `req.auth.shopId` (`403`).

---

## ۸. جریان‌های اصلی سیستم (Core System Flows)

### ۸.۱. احراز هویت OTP و نشست
```mermaid
sequenceDiagram
  participant C as Client
  participant API as Server
  participant R as Redis
  participant DB as MongoDB
  C->>API: POST /api/auth/send-otp { mobile }
  API->>R: SET otp:cooldown:{mobile} NX EX 60
  API->>R: SET otp:code:{mobile} sha256(code) EX 120
  API-->>C: 200 { expiresInSeconds: 120 }
  C->>API: POST /api/auth/verify { mobile, code }
  API->>R: INCR otp:tries:{mobile} (max 5) & timingSafeEqual
  API->>DB: findOrCreate User + load active Barber
  API->>R: SET session:{sha256(token)} {userId, activeRole:'customer'}
  API-->>C: 200 Set-Cookie token (httpOnly) + { user, isNew }
```

### ۸.۲. ماشین حالت چرخه حیات نوبت (Appointment Lifecycle)
```mermaid
stateDiagram-v2
  [*] --> held: رزرو آنلاین با بیعانه > 0 (مهلت ۱۰ دقیقه)
  [*] --> confirmed: رزرو آنلاین با بیعانه = 0
  [*] --> arrived: ثبت مشتری حضوری (walk-in)
  held --> confirmed: پرداخت موفق (gateway یا wallet)
  held --> expired: اتمام مهلت heldUntil / پرداخت ناموفق / release
  held --> cancelled: لغو توسط مشتری یا لغو اضطراری
  confirmed --> arrived: ثبت حضور (arrive)
  confirmed --> inProgress: شروع مستقیم خدمت (خودکار arrivedAt)
  confirmed --> noShow: عدم حضور دستی یا خودکار (پس از مهلت ارفاق)
  confirmed --> cancelled: لغو مشتری / تایید cancelRequest / لغو اضطراری
  arrived --> inProgress: شروع خدمت (حداکثر ۱ نوبت همزمان برای هر آرایشگر)
  arrived --> cancelled: لغو مشتری / تایید cancelRequest / لغو اضطراری
  inProgress --> completed: اتمام خدمت + ثبت finalPrice و paidInPerson
  inProgress --> cancelled: لغو اضطراری
  noShow --> arrived: بازگردانی عدم حضور (revert-no-show توسط مالک/ادمین)
```

- **قوانین کلیدی رزرو (`POST /api/appointments`)**:
  - `start.setUTCSeconds(0, 0)` پیش از بررسی مضرب ۵ دقیقه بودن.
  - فاصله حداقل ۱۵ دقیقه تا ۶۰ روز جلوتر.
  - تطابق کامل بازه `[start, end]` با `shop.workingHours` و نبودن در `shop.holidays` (در غیر این صورت `422` با `SHOP_HOLIDAY` یا `OUTSIDE_WORKING_HOURS`).
  - نبودن تداخل با `barberLeaves` (در غیر این صورت `422` با `BARBER_ON_LEAVE`).
  - جلوگیری از `SELF_BOOKING` (آرایشگر از خودش).
  - حداکثر ۱ نگه‌داشت فعال (`ACTIVE_HOLD_EXISTS`) برای هر مشتری.
  - قفل Redis `lock:barber:{barberId}:{dayKey}` برای بررسی تداخل آرایشگر (`SLOT_TAKEN`) و تداخل مشتری (`CUSTOMER_OVERLAP`).

### ۸.۳. محاسبه هوشمند تاخیر صف و عدم حضور خودکار
- پس از هر تغییر در صف روز (رزرو، پرداخت، حضور، شروع، پایان، عدم حضور، لغو، یا جاب `recalcOverruns`)، تابع `recalculateDayEstimates` صف آن آرایشگر را به ترتیب `start` مرتب کرده و `estimatedStart` و `estimatedEnd` را به‌روزرسانی می‌کند (هرگز زودتر از `start` نمی‌شود).
- اگر تغییر `estimatedStart` نسبت به `notifiedStart` حداقل `DELAY_NOTIFY_THRESHOLD_MINUTES` (پیش‌فرض ۱۰ دقیقه) باشد، یک اعلان `appointment.delayed` ثبت و `notifiedStart` به‌روزرسانی می‌شود.
- **مهلت عدم حضور خودکار (`markNoShows` Job)**:
  `deadline = max(estimatedStart, notifiedStart) + NO_SHOW_GRACE_MINUTES`
  اگر `noShowHold === true` یا `cancelRequest.status === 'pending'` باشد، جاب خودکار آن نوبت را `noShow` **نمی‌کند**.
- **هشدار اضافه‌کاری (`overtimeWarning`)**: اگر `estimatedEnd` آخرین نوبت فعال از ساعت پایان بازه کاری آرایشگاه در آن روز بیشتر شود، هشدار لاگ و در پاسخ صف برگردانده می‌شود.

### ۸.۴. سیاست‌های لغو و استرداد وجه
1. **لغو توسط مشتری (`PATCH /api/appointments/:id/cancel`)**:
   - پیش‌نمایش قبل از لغو: `GET /api/appointments/:id/cancel-preview`.
   - اگر `start - now > CUSTOMER_FREE_CANCEL_HOURS` (پیش‌فرض ۲ ساعت): بیعانه پرداخت‌شده به‌صورت کامل به کیف پول برمی‌گردد (`paymentStatus: 'refunded'`, `refundDestination: 'wallet'`, تراکنش `depositRefund`).
   - اگر ۲ ساعت یا کمتر مانده باشد: لغو انجام می‌شود ولی بیعانه ضبط می‌گردد (`paymentStatus: 'paid'`).
2. **لغو عادی توسط آرایشگاه روی نوبت آنلاین**:
   - لغو یک‌طرفه از مسیر `PATCH /cancel` با خطای `409 USE_CANCEL_REQUEST` مسدود است.
   - کارکنان درخواست لغو می‌فرستند (`POST .../cancel-request`)؛ برای `walkIn` بدون حساب کاربری بلافاصله لغو می‌شود، و برای نوبت آنلاین منتظر پاسخ مشتری (`POST /api/appointments/:id/cancel-request/respond` با `accept | reject`) می‌ماند. در صورت `accept`، حتی داخل بازه ۲ ساعته، بیعانه ۱۰۰٪ بازگردانده می‌شود.
3. **لغو اضطراری (`POST .../emergency-cancel`)**:
   - فقط `shopOwner` یا `admin/superAdmin`؛ دلیل حداقل ۵ کاراکتری الزامی، ثبت در `auditLogs`، بازگشت کامل بیعانه و ارسال اعلان `appointment.emergencyCancelled`.

### ۸.۵. مسدودکننده‌های تغییرات مدیریتی (`409 HAS_UPCOMING_APPOINTMENTS`)
تمام عملیات مخرب/محدودکننده که با نوبت‌های فعال آینده تداخل دارند از سرویس یکپارچه `src/services/blockers.js` استفاده می‌کنند:
- ویرایش `workingHours` یا `holidays` در آرایشگاه
- غیرفعال‌سازی آرایشگاه (`DELETE /api/shops/:shopId`)
- غیرفعال‌سازی آرایشگر (`DELETE /api/shops/:shopId/barbers/:barberId`)
- غیرفعال‌سازی حساب کاربرِ آرایشگر (`PATCH /api/users/:id/active` یا `DELETE /api/users/:id`)
- حذف/غیرفعال‌سازی خدمت آرایشگر (`DELETE .../services/:serviceId`)
- ثبت مرخصی جدید آرایشگر (`POST .../leaves`)

در صورت تداخل، پاسخ `409` با ساختار یکپارچه `details: { count, dates, appointments }` برمی‌گردد. اگر کلاینت `forceCancel: true` و `cancelReason` (حداقل ۵ کاراکتر) بفرستد، نوبت‌های متاثر به‌صورت یکجا با `bulkEmergencyCancel` لغو و بیعانه‌ها به کیف پول مشتریان بازگردانده می‌شوند.

### ۸.۶. کیف پول مشتری و تراکنش‌ها
- شارژ (`POST /api/wallet/topup`) در بازه `1,000` تا `50,000,000` تومان.
- پرداخت بیعانه از کیف پول (`POST /api/appointments/:id/pay` با `method: 'wallet'`): با قفل `lock:wallet:{userId}` موجودی کسر می‌شود؛ اگر در همین لحظه نگه‌داشت نوبت منقضی شده باشد (`findOneAndUpdate` ناموفق)، سیستم به‌صورت خودکار وجه را با تراکنش `depositRefund` به کیف پول برمی‌گرداند و `409 HOLD_EXPIRED` برمی‌گرداند.
- تعدیل دستی ادمین (`POST /api/users/:id/wallet-adjust`): مثبت یا منفی با `reason` حداقل ۵ کاراکتر.

### ۸.۷. اعلان‌ها، امتیازها و وضعیت زنده صف
- **اعلان‌ها**: انواع `appointment.confirmed`, `appointment.delayed`, `cancelRequest.received`, `cancelRequest.responded`, `appointment.emergencyCancelled`, `appointment.noShow`, `appointment.noShowReverted`, `review.replied`.
- **نظرات و امتیازها**: فقط برای نوبت `completed` و حداکثر ۱ نظر به ازای هر نوبت (`REVIEW_ALREADY_EXISTS`). با هر ایجاد/حذف نظر، میانگین و تعداد (`ratingAverage`, `ratingCount`) روی هر دو سند `Shop` و `Barber` بازمحاسبه می‌شود.
- **وضعیت زنده صف عمومی**: `GET /api/shops/:shopId/barbers/:barberId/queue-status` بدون افشای نام یا موبایل مشتریان، تعداد افراد در حال انجام/حاضر/تاییدشده، تاخیر و `estimatedWaitMinutes` را برمی‌گرداند.

### ۸.۸. جاب‌های پس‌زمینه (`src/jobs/`)
- **`expireHolds`** (هر ۳۰ ثانیه): نوبت‌های `held/pendingPayment` که `heldUntil <= now` دارند را `expired` می‌کند، در `auditLogs` با نقش `system` ثبت کرده و صف روز را بازمحاسبه می‌کند.
- **`markNoShows`** (هر ۳۰ ثانیه): نوبت‌های `confirmed/booked` فاقد `noShowHold` و فاقد `cancelRequest` در حال انتظار را پس از عبور از `noShowDeadline` به `noShow` تغییر می‌دهد و اعلان ثبت می‌کند.
- **`recalcOverruns`** (هر ۶۰ ثانیه): نوبت‌های `inProgress` که `estimatedEnd < now` شده‌اند را شناسایی کرده و صف روز آن‌ها را دوباره محاسبه می‌کند.

---

## ۹. فهرست کامل اندپوینت‌های API

### سلامت و موقعیت جغرافیایی
| متد | مسیر | دسترسی | توضیح |
|---|---|---|---|
| `GET` | `/` | عمومی | پاسخ ساده وضعیت سرویس |
| `GET` | `/health` | عمومی | Liveness probe (در لاگ درخواست ثبت نمی‌شود) |
| `GET` | `/health/ready` | عمومی | Readiness probe (بررسی MongoDB و Redis) |
| `GET` | `/api/locations/states` | عمومی | لیست/جستجوی استان‌های ایران (`?state=`) |
| `GET` | `/api/locations/cities` | عمومی | لیست/جستجوی شهرها (`?state_id=&state=&city=`) |

### احراز هویت و کاربران
| متد | مسیر | دسترسی | توضیح |
|---|---|---|---|
| `POST` | `/api/auth/send-otp` | عمومی | ارسال کد ۵ رقمی تایید |
| `POST` | `/api/auth/verify` | عمومی | تایید OTP و صدور کوکی `httpOnly` |
| `POST` | `/api/auth/logout` | عمومی | ابطال نشست Redis و پاک کردن کوکی |
| `GET` | `/api/auth/me` | واردشده | پروفایل، `walletBalance`، نقش‌ها و `activeRole` |
| `PATCH` | `/api/auth/active-role` | واردشده | تغییر نقش فعال در نشست فعلی |
| `PATCH` | `/api/users/me` | واردشده | ویرایش نام کاربر |
| `GET` | `/api/users` | ادمین | لیست و جستجوی کاربران (`?search=&page=&limit=`) |
| `GET` | `/api/users/:id` | ادمین | دریافت مشخصات کاربر |
| `PATCH` | `/api/users/:id/active` | ادمین | فعال/غیرفعال‌سازی (با blocker برای آرایشگر فعال) |
| `PATCH` | `/api/users/:id/roles` | سوپرادمین | اعطا یا لغو نقش `admin` |
| `POST` | `/api/users/:id/wallet-adjust` | ادمین | تعدیل دستی کیف پول (`{ amount, reason }`) |
| `DELETE` | `/api/users/:id` | ادمین | غیرفعال‌سازی کاربر (پشتیبانی از `forceCancel`) |

### آرایشگاه‌ها، جستجو، آرایشگران، مرخصی‌ها و خدمات
| متد | مسیر | دسترسی | توضیح |
|---|---|---|---|
| `GET` | `/api/shops` | اختیاری | جستجو/فیلتر (`province, city, search, serviceId, minRating, sort=newest\|rating\|name, page, limit`) + `isFavorite` |
| `POST` | `/api/shops` | ادمین | ایجاد آرایشگاه همراه با مالک |
| `GET` | `/api/shops/:shopId` | اختیاری | جزئیات آرایشگاه (همراه با `workingHours, holidays, priceVisibility, ratingAverage, ratingCount, isFavorite`) |
| `PATCH` | `/api/shops/:shopId` | مالک / ادمین | ویرایش اطلاعات، ساعت کاری، تعطیلات، `priceVisibility` (با blocker و `forceCancel`) |
| `PATCH` | `/api/shops/:shopId/activate` | ادمین | فعال‌سازی مجدد آرایشگاه |
| `PATCH` | `/api/shops/:shopId/owner` | ادمین | انتقال مالکیت آرایشگاه |
| `DELETE` | `/api/shops/:shopId` | ادمین | غیرفعال‌سازی آرایشگاه (با blocker و `forceCancel`) |
| `GET` | `/api/shops/:shopId/reports/summary` | مالک / ادمین | گزارش مالی تک‌روز یا بازه تا ۹۰ روز (`date` یا `from/to`, `barberId`) |
| `GET` | `/api/shops/:shopId/audit-logs` | مالک / ادمین | لاگ‌های ممیزی محدود به آن آرایشگاه |
| `GET` | `/api/shops/:shopId/reviews` | عمومی | لیست نظرات آرایشگاه (`barberId, page, limit`) |
| `POST` | `/api/shops/:shopId/reviews/:reviewId/reply` | مالک / ادمین | ثبت پاسخ آرایشگاه به نظر + ارسال اعلان به مشتری |
| `GET` | `/api/shops/:shopId/barbers` | اختیاری | لیست آرایشگران همراه با امتیاز |
| `POST` | `/api/shops/:shopId/barbers` | مالک / ادمین | افزودن آرایشگر به آرایشگاه |
| `PATCH` | `/api/shops/:shopId/barbers/:barberId` | مالک / ادمین | ویرایش نام نمایشی آرایشگر |
| `PATCH` | `/api/shops/:shopId/barbers/:barberId/activate` | مالک / ادمین | فعال‌سازی مجدد آرایشگر |
| `DELETE` | `/api/shops/:shopId/barbers/:barberId` | مالک / ادمین | غیرفعال‌سازی آرایشگر (با blocker و `forceCancel`) |
| `GET` | `/api/shops/:shopId/barbers/:barberId/services` | اختیاری | خدمات آرایشگر (مخفی‌سازی `price` وقتی `priceVisibility === 'loggedInOnly'` و کاربر مهمان باشد) |
| `PUT` | `/api/shops/:shopId/barbers/:barberId/services/:serviceId` | مالک / ادمین | تنظیم قیمت و مدت زمان (مضرب ۵) |
| `DELETE` | `/api/shops/:shopId/barbers/:barberId/services/:serviceId` | مالک / ادمین | حذف خدمت (با blocker و `forceCancel`) |
| `GET` | `/api/shops/:shopId/barbers/:barberId/slots` | عمومی | اسلات‌های آزاد ۵ دقیقه‌ای (`serviceId, date, excludeAppointmentId`) با کسر نوبت‌ها و مرخصی‌ها |
| `GET` | `/api/shops/:shopId/barbers/:barberId/queue-status` | عمومی | وضعیت زنده صف امروز آرایشگر و تخمین زمان انتظار |
| `GET` | `/api/shops/:shopId/barbers/:barberId/leaves` | اختیاری | مرخصی‌های آرایشگر (`from, to`)؛ فیلد `reason` فقط برای مدیر/خود آرایشگر |
| `POST` | `/api/shops/:shopId/barbers/:barberId/leaves` | خود آرایشگر / مالک / ادمین | ثبت مرخصی تمام‌روز یا ساعتی (با blocker و `forceCancel`) |
| `DELETE` | `/api/shops/:shopId/barbers/:barberId/leaves/:leaveId` | خود آرایشگر / مالک / ادمین | حذف مرخصی |
| `GET` | `/api/services` | اختیاری | لیست خدمات پایه |
| `POST/PATCH/DELETE` | `/api/services[/:id]` | ادمین | مدیریت کاتالوگ سراسری خدمات |

### نوبت‌ها و صف زنده
| متد | مسیر | دسترسی | توضیح |
|---|---|---|---|
| `POST` | `/api/appointments` | واردشده | رزرو آنلاین نوبت جدید |
| `GET` | `/api/appointments` | واردشده | لیست نوبت‌های مشتری (همراه با `hasReview`) |
| `GET` | `/api/appointments/:id` | صاحب / کارکنان / ادمین | جزئیات یک نوبت |
| `GET` | `/api/appointments/:id/cancel-preview` | صاحب نوبت | پیش‌نمایش بازه رایگان و مبلغ استرداد |
| `POST` | `/api/appointments/:id/pay` | صاحب / ادمین | پرداخت بیعانه (`method: 'gateway' \| 'wallet'`, `outcome: 'success' \| 'failure'`) |
| `POST` | `/api/appointments/:id/release` | صاحب / کارکنان / ادمین | آزادسازی دستی نگه‌داشت |
| `POST` | `/api/appointments/:id/review` | صاحب نوبت | ثبت امتیاز (`1..5`) و نظر برای نوبت `completed` |
| `PATCH` | `/api/appointments/:id` | صاحب / کارکنان / ادمین | جابه‌جایی زمان یا تغییر خدمت |
| `PATCH` | `/api/appointments/:id/cancel` | صاحب (مشتری) / walk-in | لغو با اعمال سیاست ۲ ساعت (برای آنلاین توسط کارکنان `409 USE_CANCEL_REQUEST`) |
| `POST` | `/api/appointments/:id/cancel-request/respond` | صاحب نوبت | پاسخ به درخواست لغو (`accept \| reject`) |
| `GET` | `/api/shops/:shopId/appointments` | کارکنان / ادمین | صف آرایشگاه (`date, barberId, status, page, limit`) + `closingTime, overtimeWarning` |
| `POST` | `/api/shops/:shopId/appointments/walk-in` | کارکنان / ادمین | ثبت مشتری حضوری با وضعیت `arrived` |
| `POST` | `/api/shops/:shopId/appointments/:id/arrive` | کارکنان / ادمین | ثبت حضور مشتری |
| `POST` | `/api/shops/:shopId/appointments/:id/start` | کارکنان / ادمین | شروع خدمت (`409 BARBER_BUSY` اگر نوبت درحال‌انجام دیگری باشد) |
| `POST` | `/api/shops/:shopId/appointments/:id/finish` | کارکنان / ادمین | اتمام خدمت و ثبت `finalPrice` / `paidInPerson` |
| `PATCH` | `/api/shops/:shopId/appointments/:id/no-show-hold` | کارکنان / ادمین | نگه‌داشتن نوبت در برابر عدم حضور خودکار (`{ hold: boolean }`) |
| `POST` | `/api/shops/:shopId/appointments/:id/no-show` | کارکنان / ادمین | ثبت دستی عدم حضور |
| `POST` | `/api/shops/:shopId/appointments/:id/revert-no-show` | مالک / ادمین | بازگردانی عدم حضور به `arrived` |
| `POST` | `/api/shops/:shopId/appointments/:id/cancel-request` | کارکنان / ادمین | ثبت درخواست لغو دوطرفه (یا لغو فوری walk-in) |
| `DELETE` | `/api/shops/:shopId/appointments/:id/cancel-request` | کارکنان / ادمین | پس گرفتن درخواست لغو در حال انتظار |
| `POST` | `/api/shops/:shopId/appointments/:id/emergency-cancel` | مالک / ادمین | لغو اضطراری با استرداد کامل و دلیل حداقل ۵ کاراکتر |
| `PATCH` | `/api/shops/:shopId/appointments/:id/status` | کارکنان / ادمین | مسیر جامع تغییر وضعیت صف |

### کیف پول، اعلان‌ها، علاقه‌مندی‌ها، نظرات، ممیزی و داشبورد ادمین
| متد | مسیر | دسترسی | توضیح |
|---|---|---|---|
| `GET` | `/api/wallet` | واردشده | موجودی و ۱۰ تراکنش اخیر |
| `GET` | `/api/wallet/transactions` | واردشده | دفترکل صفحه‌بندی‌شده (`page, limit, type`) |
| `POST` | `/api/wallet/topup` | واردشده | شارژ کیف پول (`1000..50000000`) |
| `GET` | `/api/notifications` | واردشده | اعلان‌ها و `unreadCount` (`page, limit, unreadOnly`) |
| `PATCH` | `/api/notifications/:id/read` | واردشده | خواندن یک اعلان |
| `POST` | `/api/notifications/read-all` | واردشده | خواندن همه اعلان‌های کاربر |
| `GET` | `/api/favorites` | واردشده | لیست آرایشگاه‌های نشان‌شده مشتری |
| `POST` | `/api/favorites/:shopId` | واردشده | افزودن به علاقه‌مندی‌ها (idempotent) |
| `DELETE` | `/api/favorites/:shopId` | واردشده | حذف از علاقه‌مندی‌ها (idempotent) |
| `DELETE` | `/api/reviews/:id` | نویسنده نظر / ادمین | حذف نظر و بازمحاسبه امتیاز آرایشگاه و آرایشگر |
| `GET` | `/api/audit-logs` | ادمین | جستجوی سراسری لاگ‌های ممیزی (`shopId, action, entityType, entityId, actorUserId, from, to, page, limit`) |
| `GET` | `/api/admin/overview` | ادمین | آمار کل پلتفرم، درآمد بازه و ۵ آرایشگاه برتر (`date` یا `from/to`) |

---

## ۱۰. کدهای خطای دامنه (Error Codes Reference)

| HTTP | `code` (یا `reasonCode`) | توضیح |
|---|---|---|
| `400` | `BAD_REQUEST` | JSON خراب، ObjectId نادرست، OTP منقضی یا نادرست |
| `401` | `UNAUTHORIZED` | عدم ارسال یا نامعتبر بودن نشست |
| `403` | `FORBIDDEN` | عدم دسترسی نقش یا عدم تطابق `shopId` |
| `404` | `NOT_FOUND` | موجودیت یافت نشد |
| `409` | `SLOT_TAKEN` | بازه زمانی آرایشگر قبلاً پر شده است |
| `409` | `CUSTOMER_OVERLAP` | مشتری در همین بازه نوبت فعال دیگری دارد |
| `409` | `ACTIVE_HOLD_EXISTS` | مشتری یک نگه‌داشت پرداخت‌نشده فعال دارد |
| `409` | `HOLD_EXPIRED` | مهلت پرداخت ۱۰ دقیقه‌ای نوبت به پایان رسیده است |
| `409` | `SELF_BOOKING` | آرایشگر نمی‌تواند از خودش نوبت بگیرد |
| `409` | `BARBER_BUSY` | آرایشگر هم‌اکنون نوبت `inProgress` دیگری دارد |
| `409` | `NEXT_CUSTOMER_ARRIVED` | مشتری بعدی حاضر است و `noShowHold` مجاز نیست |
| `409` | `INVALID_STATUS_TRANSITION` | انتقال وضعیت در ماشین حالت مجاز نیست |
| `409` | `USE_CANCEL_REQUEST` | کارکنان برای نوبت آنلاین باید درخواست لغو بفرستند |
| `409` | `CANCEL_REQUEST_PENDING` | درخواست لغو قبلی هنوز در انتظار پاسخ است |
| `409` | `NO_PENDING_CANCEL_REQUEST` | درخواست لغو فعالی وجود ندارد |
| `409` | `HAS_UPCOMING_APPOINTMENTS` | تغییر مدیریتی با نوبت‌های آینده تداخل دارد (همراه با `details: { count, dates, appointments }`) |
| `409` | `INSUFFICIENT_WALLET_BALANCE` | موجودی کیف پول برای پرداخت بیعانه کافی نیست |
| `409` | `APPOINTMENT_NOT_COMPLETED` | ثبت نظر فقط پس از اتمام خدمت مجاز است |
| `409` | `REVIEW_ALREADY_EXISTS` | برای این نوبت قبلاً نظر ثبت شده است |
| `409` | `LOCK_BUSY` | قفل Redis موقتاً در اختیار درخواست همزمان دیگری است |
| `422` | `VALIDATION_ERROR` | خطای اعتبارسنجی ورودی (`reasonCode`: `SHOP_HOLIDAY`، `OUTSIDE_WORKING_HOURS`، `BARBER_ON_LEAVE`) |
| `429` | `TOO_MANY_REQUESTS` | محدودیت cooldown یا تعداد تلاش OTP |
| `502` | `SMS_FAILED` | خطای درگاه پیامک کاوه‌نگار |

---

## ۱۱. راه‌اندازی، اسکریپت‌ها و تست

```bash
# نصب وابستگی‌ها
npm install

# تنظیم متغیرهای محیطی
cp .env.example .env

# ساخت سوپرادمین اولیه و خدمات پیش‌فرض
npm run create-superadmin -- 09121234567
npm run seed-services

# اجرای سرور در حالت توسعه
npm run dev

# اجرای تست‌ها (بدون نیاز به Mongo/Redis واقعی)
npm test            # تمام تست‌های unit و component
npm test unit       # فقط تست‌های واحد (73 تست)
npm test component  # فقط تست‌های کامپوننت (87 تست)
```

### نکات مهم دیپلوی (مانند Render)
- `Build Command`: `npm install && npm run build`
- `Start Command`: `npm start`
- روی Render مقدار `TRUST_PROXY=1`، `NODE_ENV=production` و `COOKIE_SAMESITE=none` (اگر فرانت‌اند روی دامنه متفاوت است) و `CORS_ORIGIN` دقیق آدرس فرانت‌اند را تنظیم کنید.
- اگر سرویس کاوه‌نگار متصل نیست، حتماً `SMS_ENABLED=false` بگذارید.


## الحاقیه اصلاحات همزمانی و محیط آزمایشی

- شبیه‌سازی OTP، درگاه پرداخت و شارژ کیف پول همچنان برقرار است. این حالت برای استفاده آزمایشی است، نه پول واقعی یا کاربران غیرقابل اعتماد.
- در production، عدم اتصال اولیه MongoDB یا Redis موجب توقف راه‌اندازی می‌شود؛ fallback موقت مختص محیط غیر production است.
- قفل‌های `lock:customer:{customerId}`، `lock:appointment:{appointmentId}`، `lock:barber-schedule:{barberId}` و `lock:barber-active:{barberId}` به ترتیب برای همزمانی مشتری، تغییر وضعیت نوبت، هماهنگی رزرو و مرخصی، و جلوگیری از شروع همزمان خدمت در روزهای مختلف استفاده می‌شوند. قفل‌های روزانه قبلی همچنان برقرارند و مدت قفل حین کار با بررسی مالکیت تمدید می‌شود.
- جاب‌ها در صورت عدم دریافت قفل اجرا نمی‌شوند. پیش از تغییر وضعیت نوبت، رکورد فعلی و شرایط انقضا/عدم حضور مجدداً بررسی می‌شوند.
- خطای `409 APPOINTMENT_CHANGED` یعنی اطلاعات نوبت از زمان خواندن تا اجرای عملیات تغییر کرده و باید دوباره دریافت شود.
- حذف نوبت از محاسبه اسلات با `excludeAppointmentId` به نشست معتبر و دسترسی به همان نوبت نیاز دارد؛ دلیل خصوصی مرخصی در پاسخ عمومی اسلات افشا نمی‌شود.
- در MongoDB replica set یا mongos، تغییر موجودی و ثبت دفترکل داخل تراکنش انجام می‌شود. در standalone این تضمین وجود ندارد. تراکنش سراسری وضعیت نوبت همراه با کیف پول هنوز پیاده‌سازی نشده است.
