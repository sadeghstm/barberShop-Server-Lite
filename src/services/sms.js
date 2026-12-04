'use strict';

const { config } = require('../config');
const { logger } = require('../helpers/logger');

let api;
function getApi() {
  if (!api) {
    const Kavenegar = require('kavenegar');
    api = Kavenegar.KavenegarApi({ apikey: process.env.KAVENEGAR_API_KEY });
  }
  return api;
}

function send({ receptor, message }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SMS provider timeout')), 10000);
    getApi().Send({ message, sender: process.env.SMS_SENDER, receptor }, (response, status, text) => {
      clearTimeout(timer);
      if (status === 200) return resolve(response);
      const err = new Error(`SMS provider error (status ${status})`);
      err.providerMessage = text;
      return reject(err);
    });
  });
}

async function sendText(mobile, message) {
  if (!config.smsEnabled) {
    logger.info({ mobile, message }, 'sms disabled: message skipped');
    return;
  }
  try {
    await send({ receptor: mobile, message });
  } catch (err) {
    logger.error({ mobile, err: err.message, providerMessage: err.providerMessage }, 'sms send failed');
    throw err;
  }
}

async function sendOtp(mobile, code) {
  if (!config.smsEnabled) {
    logger.info({ mobile }, 'sms disabled: use DEV_OTP_CODE');
    return;
  }
  await sendText(mobile, `سامانه نوبت‌دهی آرایشگاه\nکد تایید: ${code}`);
}

module.exports = { sendOtp, sendText };
