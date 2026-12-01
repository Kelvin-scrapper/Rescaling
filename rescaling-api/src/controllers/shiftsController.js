const Shift = require('../models/Shift');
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

module.exports = { list };
