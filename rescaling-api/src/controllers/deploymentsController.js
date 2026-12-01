const Deployment = require('../models/Deployment');
const { isDay } = require('../utils/dates');

// GET /deployments/days?limit=30
// One row per day: devices deployed (each device once per operator),
// duplicates, shared devices, and whether the stored log is complete.
async function days(req, res) {
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 120);
  res.json(await Deployment.listDays(limit));
}

// GET /deployments/matrix?days=14
// Operator x day grid of devices deployed, with per-cell flags.
async function matrix(req, res) {
  const limit = Math.min(Math.max(Number(req.query.days) || 14, 1), 60);
  res.json(await Deployment.matrix(limit));
}

// GET /deployments/summary?day=YYYY-MM-DD
async function summary(req, res) {
  if (!isDay(req.query.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  res.json(await Deployment.daySummary(req.query.day));
}

// GET /deployments/summaries?days=14
// The per-day summary for each recent day, newest first (the "by day" table).
async function summaries(req, res) {
  const limit = Math.min(Math.max(Number(req.query.days) || 14, 1), 60);
  res.json(await Deployment.daySummaries(limit));
}

// GET /deployments/log?day=YYYY-MM-DD[&operator=<id>]
async function log(req, res) {
  if (!isDay(req.query.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const operator = typeof req.query.operator === 'string' && req.query.operator ? req.query.operator : null;
  res.json(await Deployment.dayLog(req.query.day, operator));
}

module.exports = { days, matrix, summary, summaries, log };
