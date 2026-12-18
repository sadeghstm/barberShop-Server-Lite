'use strict';

const { createExpireHoldsJob, expireHoldsOnce } = require('./expireHolds');
const { createMarkNoShowsJob, markNoShowsOnce } = require('./markNoShows');
const { createRecalcOverrunsJob, recalcOverrunsOnce } = require('./recalcOverruns');

let activeJobs = [];

function startJobs() {
  if (activeJobs.length > 0) return activeJobs;
  activeJobs = [
    createExpireHoldsJob({ intervalMs: 30_000 }),
    createMarkNoShowsJob({ intervalMs: 30_000 }),
    createRecalcOverrunsJob({ intervalMs: 60_000 }),
  ];
  for (const job of activeJobs) {
    job.start();
  }
  return activeJobs;
}

function stopJobs() {
  for (const job of activeJobs) {
    job.stop();
  }
  activeJobs = [];
}

module.exports = {
  startJobs,
  stopJobs,
  expireHoldsOnce,
  markNoShowsOnce,
  recalcOverrunsOnce,
};
