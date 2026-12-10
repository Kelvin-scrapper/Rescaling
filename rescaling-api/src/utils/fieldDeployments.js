// Rescaling's /v1/metrics/deployments lists only a day's newest 500 handovers.
// /v1/field/deployments lists every one (up to 1000 per request, plenty for a
// day), with the deployer's name instead of their id. When a day's metrics
// list is cut off, this fills in the handovers it left out, so the stored log
// is complete even for hours the server wasn't syncing.
const rescaling = require('./rescalingClient');

const TZ = process.env.TIMEZONE || 'Africa/Nairobi';
const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

async function completeDay(day, dep, team) {
  if (!dep || !dep.truncated) return dep;
  let field;
  try {
    field = await rescaling.get('/v1/field/deployments', { from: day, to: day });
  } catch (err) {
    console.warn(`[sync] ${day}: full handover list unavailable (${err.message}); keeping the newest 500`);
    return dep;
  }
  const idByName = new Map((dep.operators || []).map((o) => [String(o.name || '').trim().toLowerCase(), o.id]));
  const have = new Set((dep.deployments || []).map((x) => x.id));
  const extra = [];
  for (const x of field.rows || []) {
    if (!x.id || have.has(x.id) || (team && x.team_id && x.team_id !== team)) continue;
    const operatorId = idByName.get(String(x.deployed_by_name || '').trim().toLowerCase());
    if (!operatorId) continue; // deployer not among the day's operators
    have.add(x.id);
    extra.push({
      id: x.id,
      operator_id: operatorId,
      day: x.local_day || day,
      deployed_at: x.handed_over_at || null,
      time: x.handed_over_at ? hhmm.format(new Date(x.handed_over_at)) : null,
      device_serial: x.device_serial || null,
      business_name: x.business_name || null,
    });
  }
  const deployments = [...(dep.deployments || []), ...extra];
  // Complete when the full list wasn't cut off itself and covers the total.
  const truncated = Boolean(field.truncated) || deployments.length < (dep.total || 0);
  return { ...dep, deployments, truncated };
}

module.exports = { completeDay };
