'use strict';
const DONE_FRESH_MS = 30000; // ignore "done" records older than this (history replay on start-up)

function lineTime(obj, fallback) {
  const t = obj && obj.timestamp ? Date.parse(obj.timestamp) : NaN;
  return Number.isFinite(t) ? t : fallback;
}

module.exports = { DONE_FRESH_MS, lineTime };
