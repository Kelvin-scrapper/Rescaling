const Shift = require('../models/Shift');
const Footage = require('../models/Footage');
const { isDay } = require('../utils/dates');
const { workersOf } = require('../utils/workerHours');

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

const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

// The days to show and the days to compare them with.
// day:  one day, against the day with data before it.
// week: Monday to Sunday (or the newest processed day), against the same days a week earlier.
// N:    the last N days, against the N days before.
function period(view, date, dayList) {
  const last = dayList[0].day;
  const first = dayList[dayList.length - 1].day;
  if (view === 'day') {
    const earlier = dayList.find((d) => d.day < date)?.day ?? null;
    return {
      from: date, to: date, prevFrom: earlier, prevTo: earlier, comparable: Boolean(earlier),
      prevDate: earlier, nextDate: dayList.filter((d) => d.day > date).pop()?.day ?? null,
    };
  }
  const monday = mondayOf(date);
  const sunday = addDays(monday, 6);
  const from = view === 'week' ? monday : addDays(last, 1 - view);
  const to = view === 'week' && sunday < last ? sunday : last;
  const back = view === 'week' ? 7 : view;
  const prevFrom = addDays(from, -back);
  const week = view === 'week';
  return {
    from, to, prevFrom, prevTo: addDays(to, -back), comparable: first <= prevFrom,
    prevDate: week && first < monday ? addDays(monday, -7) : null,
    nextDate: week && last > sunday ? addDays(monday, 7) : null,
  };
}

// Totals per day (newest 30) or per Monday-to-Sunday week (newest 12).
function historyOf(view, dayList) {
  const key = view === 'week' ? mondayOf : (d) => d;
  return [...new Set(dayList.map((d) => key(d.day)))].slice(0, view === 'week' ? 12 : 30).map((date) => ({
    date, ...addUp(dayList.filter((d) => key(d.day) === date)),
  }));
}

// GET /shifts/performance?view=day|week[&date=YYYY-MM-DD]  or  ?days=7|14|30
// Operators and team managers over one day, one week, or the last N days up to
// the newest processed day, with the period before when the history covers it.
async function performance(req, res) {
  const { view: asked = 'day', date: wanted } = req.query;
  const view = req.query.days === undefined ? asked : Number(req.query.days);
  if (!['day', 'week', ...PERFORMANCE_DAYS].includes(view)) {
    return res.status(400).json({ error: 'view must be day or week, or days must be 7, 14 or 30' });
  }
  if (wanted !== undefined && (!isDay(wanted) || Number.isNaN(Date.parse(`${wanted}T00:00:00Z`)))) {
    return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  }
  const dayList = await Shift.dayTotals();
  const base = { view, target: TARGET_HOURS, firstDay: null, lastDay: null, from: null, to: null };
  if (!dayList.length) return res.json(base);

  const lastDay = dayList[0].day;
  const firstDay = dayList[dayList.length - 1].day;
  // A date outside the stored days shows the nearest one.
  const date = !wanted || wanted > lastDay ? lastDay : wanted < firstDay ? firstDay : wanted;
  const p = period(view, date, dayList);
  const now = await Shift.totals(p.from, p.to);
  const before = p.comparable ? await Shift.totals(p.prevFrom, p.prevTo) : [];
  const byId = new Map(before.map((r) => [r.operatorId, r]));
  res.json({
    ...base, ...p, firstDay, lastDay,
    totals: addUp(now),
    previous: p.comparable ? addUp(before) : null,
    managers: byManager(now, before),
    operators: now.map((r) => ({
      ...withRates(r),
      previous: byId.has(r.operatorId) ? withRates(byId.get(r.operatorId)) : null,
    })),
    approvedByDay: view === 'week' ? await Shift.approvedByDay(p.from, p.to) : [],
    history: view === 'day' || view === 'week' ? historyOf(view, dayList) : [],
  });
}

// GET /shifts/performance/operators/:id — every day one operator has footage, newest first.
async function operatorPerformance(req, res) {
  const days = await Shift.dayTotals(req.params.id);
  res.json({ target: TARGET_HOURS, days: days.map(({ day, ...f }) => ({ date: day, ...withRates(f) })) });
}

const realDay = (d) => isDay(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

// ?from=&to= as { from, to }, or null when they are not a valid range.
function rangeOf({ from, to }) {
  return realDay(from) && realDay(to) && from <= to ? { from, to } : null;
}

const BAD_RANGE = { error: 'from and to must be YYYY-MM-DD, from first' };

// GET /shifts/performance/operators/:id/workers?from=&to= — the operator's
// workers with their recorded and approved hours.
async function operatorWorkers(req, res) {
  const days = rangeOf(req.query);
  if (!days) return res.status(400).json(BAD_RANGE);
  try {
    res.json({ ...days, workers: await workersOf(req.params.id, days.from, days.to) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
}

// GET /shifts/performance/workers?from=&to= — the same for every operator with footage.
async function allWorkers(req, res) {
  const days = rangeOf(req.query);
  if (!days) return res.status(400).json(BAD_RANGE);
  const operators = await Shift.totals(days.from, days.to);
  const lists = new Array(operators.length);
  let next = 0;
  const run = async () => {
    for (let i = next++; i < operators.length; i = next++) {
      lists[i] = await workersOf(operators[i].operatorId, days.from, days.to);
    }
  };
  try {
    await Promise.all(Array.from({ length: 4 }, run)); // 4 operators at a time
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
  res.json({
    ...days,
    workers: operators.flatMap((o, i) => lists[i].map((w) => ({ operatorId: o.operatorId, operator: o.name, manager: o.manager, ...w }))),
  });
}

module.exports = { list, devices, performance, operatorPerformance, operatorWorkers, allWorkers };
