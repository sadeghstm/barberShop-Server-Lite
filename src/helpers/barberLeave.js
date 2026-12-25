'use strict';

const { dayRange, dayKeyOfTehran } = require('./dayRange');
const { parseClockMinutes, formatClockMinutes, dateTimeFromTehran } = require('./schedule');
const { AppError } = require('./AppError');
const v = require('./validate');

function normalizeLeaveInput({ date, isFullDay = true, startTime = null, endTime = null, reason = '' }) {
  const validDate = v.dayKey(date, 'date');
  const fullDay = Boolean(isFullDay);
  const cleanReason =
    reason === undefined || reason === null || String(reason).trim() === ''
      ? ''
      : v.string(reason, 'reason', { min: 0, max: 200 });

  if (fullDay) {
    return {
      date: validDate,
      isFullDay: true,
      startTime: null,
      endTime: null,
      reason: cleanReason,
    };
  }

  const startMin = parseClockMinutes(startTime, { allow24: false, field: 'startTime' });
  const endMin = parseClockMinutes(endTime, { allow24: true, field: 'endTime' });
  if (startMin >= endMin) {
    throw AppError.validation('ساعت پایان مرخصی باید بعد از ساعت شروع باشد', [
      { field: 'endTime', message: 'ساعت پایان باید بزرگ‌تر از ساعت شروع باشد' },
    ]);
  }

  return {
    date: validDate,
    isFullDay: false,
    startTime: formatClockMinutes(startMin),
    endTime: formatClockMinutes(endMin),
    reason: cleanReason,
  };
}

function leaveToInterval(leave) {
  if (!leave || !leave.date) return null;
  if (leave.isFullDay) {
    const { from, to } = dayRange(leave.date);
    return { start: from, end: to, leave };
  }
  const startMin = parseClockMinutes(leave.startTime, { allow24: false });
  const endMin = parseClockMinutes(leave.endTime, { allow24: true });
  return {
    start: dateTimeFromTehran(leave.date, startMin),
    end: dateTimeFromTehran(leave.date, endMin),
    leave,
  };
}

function leavesToBusyIntervals(leaves = []) {
  const out = [];
  for (const leave of leaves) {
    try {
      const iv = leaveToInterval(leave);
      if (iv) out.push({ start: iv.start, end: iv.end });
    } catch {
      // Ignore malformed legacy entry safely
    }
  }
  return out;
}

function findOverlappingLeave({ leaves = [], start, end }) {
  const startDate = new Date(start);
  const endDate = new Date(end);
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();
  const dayKey = dayKeyOfTehran(startDate);

  for (const leave of leaves) {
    if (!leave || leave.date !== dayKey) continue;
    try {
      const iv = leaveToInterval(leave);
      if (!iv) continue;
      if (startMs < iv.end.getTime() && endMs > iv.start.getTime()) {
        return leave;
      }
    } catch {
      // Ignore malformed entry
    }
  }
  return null;
}

function appointmentOverlapsLeave(appointment, leave) {
  if (!appointment || !leave) return false;
  const iv = leaveToInterval(leave);
  if (!iv) return false;
  const aStart = new Date(appointment.start).getTime();
  const aEnd = new Date(appointment.end).getTime();
  return aStart < iv.end.getTime() && aEnd > iv.start.getTime();
}

module.exports = {
  normalizeLeaveInput,
  leaveToInterval,
  leavesToBusyIntervals,
  findOverlappingLeave,
  appointmentOverlapsLeave,
};
