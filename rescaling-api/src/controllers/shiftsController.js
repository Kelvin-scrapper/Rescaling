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

const PERFORMANCE_DAYS = [7, 14, 30];
const TARGET_HOURS = 3.5; // approved hours per camera per day

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function withRates(f) {
  const reviewed = f.approvedHours + f.refusedHours;
  return {
    ...f,
    yield: reviewed ? f.approvedHours / reviewed : null,
    hoursPerCamera: f.cameras ? f.approvedHours / f.cameras : null,
  };
}

function addUp(rows) {
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  return withRates(Object.fromEntries(
    ['days', 'cameras', 'shifts', 'recordedHours', 'approvedHours', 'refusedHours', 'waitingHours'].map((k) => [k, sum(k)])
  ));
}

// One entry per team manager; operators with no manager in Rescaling are grouped under null.
function byManager(now, before) {
  return [...new Set(now.map((r) => r.manager))].map((name) => {
    const team = now.filter((r) => r.manager === name);
    const was = before.filter((r) => r.manager === name);
    return {
      name,
      operators: team.length,
      onTarget: team.filter((r) => withRates(r).hoursPerCamera >= TARGET_HOURS).length,
      ...addUp(team),
      previous: was.length ? addUp(was) : null,
    };
  });
}

// GET /shifts/performance?days=7|14|30
// Operators and team managers over the last N days up to the newest processed day, and over the
// N days before (only when the stored history covers all of them).
async function performance(req, res) {
  const days = req.query.days === undefined ? 14 : Number(req.query.days);
  if (!PERFORMANCE_DAYS.includes(days)) return res.status(400).json({ error: 'days must be 7, 14 or 30' });
  const { first, last: to } = await Shift.dayBounds();
  const from = to && addDays(to, 1 - days);
  const prevTo = to && addDays(from, -1);
  const prevFrom = to && addDays(from, -days);
  const comparable = Boolean(to && first <= prevFrom);
  const now = to ? await Shift.totals(from, to) : [];
  const before = comparable ? await Shift.totals(prevFrom, prevTo) : [];
  const byId = new Map(before.map((r) => [r.operatorId, r]));
  res.json({
    days, target: TARGET_HOURS, from, to, prevFrom, prevTo, firstDay: first, comparable,
    totals: addUp(now),
    previous: comparable ? addUp(before) : null,
    managers: byManager(now, before),
    operators: now.map((r) => ({
      ...withRates(r),
      previous: byId.has(r.operatorId) ? withRates(byId.get(r.operatorId)) : null,
    })),
  });
}

module.exports = { list, devices, performance };
