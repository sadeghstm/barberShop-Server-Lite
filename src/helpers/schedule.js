'use strict';

const { TEHRAN_OFFSET_MINUTES } = require('../constants/time');
const { dayRange, dayKeyOfTehran } = require('./dayRange');
const { AppError } = require('./AppError');
const v = require('./validate');

const MINUTE_MS = 60 * 1000;
const OFFSET_MS = TEHRAN_OFFSET_MINUTES * MINUTE_MS;

const WEEKDAYS = Object.freeze(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri']);
const JS_DAY_TO_KEY = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const PRICE_VISIBILITIES = Object.freeze(['loggedInOnly', 'public']);

const CLOCK_PATTERN = /^(\d{2}):(\d{2})$/;

function defaultWorkingHours() {
  return WEEKDAYS.map((day) => ({
    day,
    isOpen: day !== 'fri',
    intervals: day === 'fri' ? [] : [{ start: '09:00', end: '21:00' }],
  }));
}

function tehranWeekdayKey(input) {
  const dayKey = input instanceof Date ? dayKeyOfTehran(input) : v.dayKey(input, 'date');
  const utcMidnight = new Date(`${dayKey}T00:00:00Z`);
  return JS_DAY_TO_KEY[utcMidnight.getUTCDay()];
}

function parseClockMinutes(hhmm, { allow24 = false, field = 'time' } = {}) {
  if (typeof hhmm !== 'string') {
    throw AppError.validation(`فرمت ساعت ${field} باید به شکل HH:mm باشد`, [{ field, message: 'فرمت ساعت معتبر نیست' }]);
  }
  const trimmed = hhmm.trim();
  const match = CLOCK_PATTERN.exec(trimmed);
  if (!match) {
    throw AppError.validation(`فرمت ساعت ${field} باید به شکل HH:mm باشد`, [{ field, message: 'فرمت ساعت باید HH:mm باشد' }]);
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (hours === 24 && minutes === 0) {
    if (!allow24) {
      throw AppError.validation('ساعت 24:00 فقط برای پایان بازه مجاز است', [{ field, message: 'ساعت شروع نمی‌تواند 24:00 باشد' }]);
    }
    return 24 * 60;
  }

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw AppError.validation(`ساعت ${field} خارج از محدوده 00:00 تا 23:59 است`, [{ field, message: 'ساعت خارج از محدوده مجاز است' }]);
  }

  if (minutes % 5 !== 0) {
    throw AppError.validation(`دقیقه در ${field} باید مضرب ۵ باشد`, [{ field, message: 'دقیقه باید مضرب ۵ باشد' }]);
  }

  return hours * 60 + minutes;
}

function formatClockMinutes(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function validateWorkingHours(workingHours) {
  if (!Array.isArray(workingHours) || workingHours.length === 0) {
    throw AppError.validation('ساعات کاری باید آرایه‌ای از روزهای هفته باشد', [
      { field: 'workingHours', message: 'ساعات کاری الزامی است' },
    ]);
  }

  const byDay = new Map(defaultWorkingHours().map((d) => [d.day, d]));
  const seen = new Set();

  for (const entry of workingHours) {
    if (!entry || typeof entry !== 'object') {
      throw AppError.validation('هر آیتم ساعات کاری باید یک آبجکت معتبر باشد', [
        { field: 'workingHours', message: 'آیتم ساعات کاری معتبر نیست' },
      ]);
    }

    const day = v.oneOf(entry.day, 'workingHours.day', WEEKDAYS);
    if (seen.has(day)) {
      throw AppError.validation(`روز ${day} در ساعات کاری تکراری است`, [
        { field: 'workingHours.day', message: `روز ${day} تکراری است` },
      ]);
    }
    seen.add(day);

    const isOpen = v.boolean(entry.isOpen, 'workingHours.isOpen');
    const rawIntervals = entry.intervals === undefined && !isOpen ? [] : entry.intervals;

    if (!Array.isArray(rawIntervals)) {
      throw AppError.validation(`بازه‌های کاری روز ${day} باید آرایه باشد`, [
        { field: 'workingHours.intervals', message: 'بازه‌های کاری باید آرایه باشد' },
      ]);
    }

    if (isOpen && rawIntervals.length === 0) {
      throw AppError.validation(`برای روز باز (${day}) حداقل یک بازه کاری الزامی است`, [
        { field: 'workingHours.intervals', message: 'حداقل یک بازه کاری برای روز باز وارد کنید' },
      ]);
    }

    const parsedIntervals = rawIntervals.map((iv) => {
      if (!iv || typeof iv !== 'object') {
        throw AppError.validation('بازه کاری نامعتبر است', [
          { field: 'workingHours.intervals', message: 'بازه کاری باید شامل start و end باشد' },
        ]);
      }
      const startMin = parseClockMinutes(iv.start, { allow24: false, field: 'workingHours.intervals.start' });
      const endMin = parseClockMinutes(iv.end, { allow24: true, field: 'workingHours.intervals.end' });
      if (startMin >= endMin) {
        throw AppError.validation(`در روز ${day} ساعت پایان باید بزرگ‌تر از ساعت شروع باشد`, [
          { field: 'workingHours.intervals', message: 'ساعت پایان باید بعد از ساعت شروع باشد' },
        ]);
      }
      return {
        startMin,
        endMin,
        start: formatClockMinutes(startMin),
        end: formatClockMinutes(endMin),
      };
    });

    parsedIntervals.sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < parsedIntervals.length; i += 1) {
      if (parsedIntervals[i].startMin < parsedIntervals[i - 1].endMin) {
        throw AppError.validation(`بازه‌های کاری روز ${day} با هم تداخل دارند`, [
          { field: 'workingHours.intervals', message: 'بازه‌های کاری یک روز نباید هم‌پوشانی داشته باشند' },
        ]);
      }
    }

    byDay.set(day, {
      day,
      isOpen,
      intervals: parsedIntervals.map(({ start, end }) => ({ start, end })),
    });
  }

  return WEEKDAYS.map((day) => byDay.get(day));
}

function normalizeWorkingHours(workingHours) {
  if (!Array.isArray(workingHours) || workingHours.length === 0) {
    return defaultWorkingHours();
  }
  const byDay = new Map(defaultWorkingHours().map((d) => [d.day, d]));
  for (const entry of workingHours) {
    if (entry && WEEKDAYS.includes(entry.day)) {
      const isOpen = Boolean(entry.isOpen);
      const intervals = Array.isArray(entry.intervals)
        ? entry.intervals
            .filter((iv) => iv && typeof iv.start === 'string' && typeof iv.end === 'string')
            .map((iv) => ({ start: iv.start, end: iv.end }))
        : [];
      byDay.set(entry.day, { day: entry.day, isOpen, intervals });
    }
  }
  return WEEKDAYS.map((day) => byDay.get(day));
}

function validateHolidays(holidays) {
  if (!Array.isArray(holidays)) {
    throw AppError.validation('لیست تعطیلات باید آرایه باشد', [{ field: 'holidays', message: 'لیست تعطیلات باید آرایه باشد' }]);
  }

  const byDate = new Map();
  for (const item of holidays) {
    if (!item || typeof item !== 'object') {
      throw AppError.validation('هر آیتم تعطیلات باید شامل تاریخ باشد', [
        { field: 'holidays', message: 'آیتم تعطیلات نامعتبر است' },
      ]);
    }
    const date = v.dayKey(item.date, 'holidays.date');
    const reason =
      item.reason === undefined || item.reason === null
        ? ''
        : v.string(item.reason, 'holidays.reason', { min: 0, max: 120, optional: true }) ?? '';
    byDate.set(date, { date, reason });
  }

  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function dateTimeFromTehran(dayKey, minutesSinceMidnight) {
  const validDayKey = v.dayKey(dayKey, 'date');
  const { from } = dayRange(validDayKey);
  return new Date(from.getTime() + minutesSinceMidnight * MINUTE_MS);
}

function isWithinWorkingSchedule({ shop, start, end }) {
  const startDate = new Date(start);
  const endDate = new Date(end);

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate.getTime() <= startDate.getTime()) {
    return {
      ok: false,
      reasonCode: 'OUTSIDE_WORKING_HOURS',
      message: 'بازه زمانی نوبت معتبر نیست',
    };
  }

  const startDayKey = dayKeyOfTehran(startDate);
  const { from } = dayRange(startDayKey);
  const startMin = (startDate.getTime() - from.getTime()) / MINUTE_MS;
  const endMin = (endDate.getTime() - from.getTime()) / MINUTE_MS;

  if (startMin < 0 || endMin > 24 * 60) {
    return {
      ok: false,
      reasonCode: 'OUTSIDE_WORKING_HOURS',
      message: 'زمان نوبت خارج از ساعات کاری آرایشگاه است',
    };
  }

  const holidays = Array.isArray(shop?.holidays) ? shop.holidays : [];
  const holiday = holidays.find((h) => h && h.date === startDayKey);
  if (holiday) {
    return {
      ok: false,
      reasonCode: 'SHOP_HOLIDAY',
      message: holiday.reason ? `آرایشگاه در این تاریخ تعطیل است (${holiday.reason})` : 'آرایشگاه در این تاریخ تعطیل است',
    };
  }

  const weekday = tehranWeekdayKey(startDayKey);
  const workingHours = normalizeWorkingHours(shop?.workingHours);
  const dayConfig = workingHours.find((d) => d.day === weekday);

  if (!dayConfig || !dayConfig.isOpen || !Array.isArray(dayConfig.intervals) || dayConfig.intervals.length === 0) {
    return {
      ok: false,
      reasonCode: 'OUTSIDE_WORKING_HOURS',
      message: 'آرایشگاه در این روز هفته تعطیل است',
    };
  }

  const fitsInInterval = dayConfig.intervals.some((iv) => {
    try {
      const ivStart = parseClockMinutes(iv.start, { allow24: false });
      const ivEnd = parseClockMinutes(iv.end, { allow24: true });
      return startMin >= ivStart && endMin <= ivEnd;
    } catch {
      return false;
    }
  });

  if (!fitsInInterval) {
    return {
      ok: false,
      reasonCode: 'OUTSIDE_WORKING_HOURS',
      message: 'زمان انتخابی خارج از ساعات کاری آرایشگاه است',
    };
  }

  return { ok: true };
}

function computeAvailableSlots({
  shop,
  dayKey,
  durationMinutes,
  busyIntervals = [],
  now = new Date(),
  leadMinutes = 15,
  stepMinutes = 5,
}) {
  const validDayKey = v.dayKey(dayKey, 'date');
  const holidays = Array.isArray(shop?.holidays) ? shop.holidays : [];
  const holiday = holidays.find((h) => h && h.date === validDayKey);

  if (holiday) {
    return {
      date: validDayKey,
      durationMinutes,
      isClosed: true,
      closedReason: holiday.reason || 'تعطیل رسمی / مرخصی آرایشگاه',
      slots: [],
    };
  }

  const weekday = tehranWeekdayKey(validDayKey);
  const workingHours = normalizeWorkingHours(shop?.workingHours);
  const dayConfig = workingHours.find((d) => d.day === weekday);

  if (!dayConfig || !dayConfig.isOpen || !Array.isArray(dayConfig.intervals) || dayConfig.intervals.length === 0) {
    return {
      date: validDayKey,
      durationMinutes,
      isClosed: true,
      closedReason: 'خارج از روزهای کاری آرایشگاه',
      slots: [],
    };
  }

  const cutoffMs = new Date(now).getTime() + leadMinutes * MINUTE_MS;
  const normalizedBusy = (busyIntervals || []).map((b) => ({
    startMs: new Date(b.start).getTime(),
    endMs: new Date(b.end).getTime(),
  }));

  const slots = [];
  for (const iv of dayConfig.intervals) {
    const startMin = parseClockMinutes(iv.start, { allow24: false });
    const endMin = parseClockMinutes(iv.end, { allow24: true });

    for (let m = startMin; m + durationMinutes <= endMin; m += stepMinutes) {
      const slotStart = dateTimeFromTehran(validDayKey, m);
      const slotEnd = dateTimeFromTehran(validDayKey, m + durationMinutes);
      const slotStartMs = slotStart.getTime();
      const slotEndMs = slotEnd.getTime();

      if (slotStartMs < cutoffMs) continue;

      const overlapsBusy = normalizedBusy.some((b) => slotStartMs < b.endMs && slotEndMs > b.startMs);
      if (overlapsBusy) continue;

      slots.push({
        start: slotStart.toISOString(),
        end: slotEnd.toISOString(),
        label: formatClockMinutes(m),
      });
    }
  }

  return {
    date: validDayKey,
    durationMinutes,
    isClosed: false,
    closedReason: '',
    slots,
  };
}

module.exports = {
  WEEKDAYS,
  PRICE_VISIBILITIES,
  OFFSET_MS,
  defaultWorkingHours,
  normalizeWorkingHours,
  tehranWeekdayKey,
  parseClockMinutes,
  formatClockMinutes,
  validateWorkingHours,
  validateHolidays,
  dateTimeFromTehran,
  isWithinWorkingSchedule,
  computeAvailableSlots,
};
