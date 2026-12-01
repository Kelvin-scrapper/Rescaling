require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return v;
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: required('DATABASE_URL'),

  // Dashboard login (the people who open the website)
  dashboardUser: required('DASHBOARD_USER'),
  dashboardPassword: required('DASHBOARD_PASSWORD'),
  jwtSecret: required('JWT_SECRET'),

  // Rescaling account the server uses to pull data
  rescalingUser: required('RESCALING_USERNAME'),
  rescalingPassword: required('RESCALING_PASSWORD'),
  rescalingApi: process.env.RESCALING_API || 'https://api.rescaling.ai',

  // What to pull (same filters as the app.rescaling.ai URL)
  country: process.env.RESCALING_COUNTRY || 'KE',
  team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
  shiftOperator: process.env.RESCALING_SHIFT_OPERATOR || '01a1b74f-2194-7351-aac9-d684515bd049',
  timezone: process.env.TIMEZONE || 'Africa/Nairobi',

  syncMinutes: Number(process.env.SYNC_MINUTES || 5),
  deploymentDays: Number(process.env.DEPLOYMENT_DAYS || 14), // re-pulled every sync
  shiftDays: Number(process.env.SHIFT_DAYS || 14),
};
