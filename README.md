# سرور نسخه ساده — سامانه نوبت‌دهی آرایشگاه

Node.js + Express 5 + MongoDB (mongoose) + Redis (فقط برای کد تایید و نشست ورود).

## اجرا
```bash
cp .env.example .env
npm install
npm run create-superadmin -- 09121234567
npm run seed-services
npm run dev
```
سرور روی `http://localhost:3000` بالا می‌آید. در حالت development کد تایید همیشه `12345` است و پیامکی ارسال نمی‌شود.

## تست
```bash
npm test
npm test unit
npm test component
```

## مسیرها
| مسیر | دسترسی |
|---|---|
| `POST /api/auth/send-otp` | عمومی |
| `POST /api/auth/verify` | عمومی |
| `POST /api/auth/logout`، `GET /api/auth/me` | واردشده |
| `PATCH /api/users/me` | واردشده |
| `GET /api/users`، `GET /api/users/:id`، `DELETE /api/users/:id` | ادمین |
| `GET /api/shops`، `GET /api/shops/:shopId` | عمومی |
| `POST /api/shops`، `DELETE /api/shops/:shopId` | ادمین |
| `PATCH /api/shops/:shopId` | مالک آن آرایشگاه / ادمین |
| `GET /api/shops/:shopId/barbers` | عمومی |
| `POST`، `PATCH`، `DELETE /api/shops/:shopId/barbers[/:barberId]` | مالک / ادمین |
| `GET /api/services` | عمومی |
| `POST`، `PATCH`، `DELETE /api/services[/:id]` | ادمین |
| `GET /api/shops/:shopId/barbers/:barberId/services` | عمومی |
| `PUT`، `DELETE /api/shops/:shopId/barbers/:barberId/services/:serviceId` | مالک / ادمین |
| `POST /api/appointments`، `GET /api/appointments` | واردشده |
| `GET /api/appointments/:id`، `PATCH /api/appointments/:id/cancel` | صاحب نوبت / کارکنان آرایشگاه / ادمین |
| `GET /api/shops/:shopId/appointments?date=YYYY-MM-DD` | آرایشگر یا مالک آن آرایشگاه / ادمین |
| `PATCH /api/shops/:shopId/appointments/:id/status` | آرایشگر یا مالک آن آرایشگاه / ادمین |
| `GET /health`، `GET /health/ready` | عمومی |
