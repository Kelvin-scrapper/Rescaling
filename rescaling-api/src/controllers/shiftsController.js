const Shift = require('../models/Shift');
const Footage = require('../models/Footage');
const { isDay } = require('../utils/dates');

// GET /shifts[?day=YYYY-MM-DD]
// Days that have shift data, plus per-operator figures for the requested day
// (default: the latest day with data).
async function list(req, res) {
  const days = await Shift.listDays();
  if (req.query.day !== undefined && !isDay(req.query.day)) {
    return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  }
  const day = req.query.day || days[0]?.day || null;
  res.json({ day, days, operators: day ? await Shift.forDay(day) : [] });
}

// GET /shifts/devices?day=YYYY-MM-DD&operator=Name — the monos an operator's
// footage came from that day, with hours per mono.
async function devices(req, res) {
  if (!isDay(req.query.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const operator = typeof req.query.operator === 'string' ? req.query.operator.trim() : '';
  if (!operator) return res.status(400).json({ error: 'operator is required' });
  res.json({ day: req.query.day, operator, devices: await Footage.operatorDevices(req.query.day, operator) });
}

module.exports = { list, devices };
