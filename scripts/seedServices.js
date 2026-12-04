'use strict';

const { connectMongo, disconnectMongo } = require('../src/db/mongo');
const Service = require('../src/models/Service');

const DEFAULTS = ['اصلاح سر', 'اصلاح ریش', 'اصلاح سر و ریش', 'رنگ مو', 'کوتاهی با ماشین'];

async function main() {
  await connectMongo();
  for (const title of DEFAULTS) {
    await Service.updateOne({ title }, { $setOnInsert: { title } }, { upsert: true });
  }
  console.log(`${DEFAULTS.length} خدمت پایه آماده است`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(disconnectMongo);
