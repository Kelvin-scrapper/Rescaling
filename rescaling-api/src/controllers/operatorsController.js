const Operator = require('../models/Operator');
const { daysBack } = require('../utils/dates');

// Look-back window in calendar days, ending today (local time).
function fromDay(req) {
  const n = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
  return { n, from: daysBack(n)[n - 1] };
}

// GET /operators?days=14 — operators with deployments in the window.
async function list(req, res) {
  const { n, from } = fromDay(req);
  res.json({ days: n, from, operators: await Operator.list(from) });
}

// GET /operators/:id?days=14 — one operator's devices, by day and by device.
async function show(req, res) {
  const { n, from } = fromDay(req);
  const history = await Operator.history(req.params.id, from);
  if (!history) return res.status(404).json({ error: 'Operator not found' });
  res.json({ ...history, rangeDays: n });
}

module.exports = { list, show };
