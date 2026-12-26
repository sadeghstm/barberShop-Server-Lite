# سرور — سامانه نوبت‌دهی آرایشگاه (`barbershop-server-lite`)

API کامل نوبت‌دهی آرایشگاه بر پایه Node.js (`>=20.12`)، Express 5، MongoDB (Mongoose) و Redis (`ioredis`) همراه با صف زنده، کیف پول، گزارش‌های مالی، اعلان‌ها، امتیاز و نظرات، مرخصی آرایشگر، علاقه‌مندی‌ها و لاگ ممیزی append-only.

> برای مستند کامل معماری، مدل‌های داده، ماشین حالت نوبت، کلیدهای Redis، متغیرهای محیطی، کدهای خطا و تمام اندپوینت‌ها به فایل [`SYSTEM_ARCHITECTURE.md`](./SYSTEM_ARCHITECTURE.md) مراجعه کنید.

## اجرا

```bash
cp .env.example .env
npm install
npm run create-superadmin -- 09121234567
npm run seed-services
npm run dev
```

سرور روی `http://localhost:3000` بالا می‌آید. در حالت `development` (وقتی `SMS_ENABLED=false` است) کد تایید پیش‌فرض `12345` است و پیامکی ارسال نمی‌شود.

## تست

```bash
npm test            # تمام تست‌های unit و component
npm test unit       # فقط تست‌های واحد (73 تست)
npm test component  # فقط تست‌های کامپوننت (87 تست)
```

## خلاصه ماژول‌های API

- **سلامت و مکان‌ها**: `/health`، `/health/ready`، `/api/locations/states`، `/api/locations/cities`
- **احراز هویت و کاربران**: `/api/auth/*`، `/api/users/*` (شامل تغییر نقش فعال و تعدیل کیف پول)
- **آرایشگاه‌ها و جستجو**: `/api/shops` (جستجو، فیلتر شهر/استان/خدمت/حداقل امتیاز و مرتب‌سازی)، ساعات کاری، تعطیلات، `priceVisibility`
- **آرایشگران، خدمات و مرخصی‌ها**: `/api/shops/:shopId/barbers/*`، `/api/services/*`، `/slots`، `/queue-status`، `/leaves`
- **نوبت‌ها و صف زنده**: `/api/appointments/*` و `/api/shops/:shopId/appointments/*` (نگه‌داشت ۱۰ دقیقه‌ای، پرداخت درگاه/کیف پول، حضور، شروع/اتمام، `noShowHold`، درخواست لغو دوطرفه و لغو اضطراری)
- **کیف پول**: `/api/wallet/*`
- **اعلان‌ها**: `/api/notifications/*`
- **نظرات و امتیازها**: `/api/shops/:shopId/reviews`، `/api/appointments/:id/review`، `/api/reviews/:id`
- **علاقه‌مندی‌ها**: `/api/favorites/*`
- **گزارش‌ها و ممیزی**: `/api/shops/:shopId/reports/summary`، `/api/admin/overview`، `/api/shops/:shopId/audit-logs`، `/api/audit-logs`


### Deployment safety

MongoDB and Redis must be reachable at production startup; in-memory fallback is development-only. OTP, gateway payment and wallet top-up intentionally remain simulated until real providers are integrated. Do not expose this simulation to untrusted users or real funds. OTP consumption remains atomic.

Wallet balance and ledger updates use a MongoDB transaction when connected to a replica set or mongos. Standalone MongoDB retains the existing non-transactional development behavior. Payment/cancellation state and wallet balance are not yet a single cross-document transaction.
