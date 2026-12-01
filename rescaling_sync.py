# Rescaling -> Google Sheets sync (Python version, for Google Colab).
# The notebook rescaling_colab.ipynb embeds this same code.

import time, datetime, traceback
from zoneinfo import ZoneInfo
import requests

API = 'https://api.rescaling.ai'

CONFIG = {
    'country': 'KE',
    'team': '01a1b640-dfee-7187-9065-443e5efa243a',
    'shift_operator': '01a1b74f-2194-7351-aac9-d684515bd049',
    'period': 'all',
    'days': 14,                    # Operators + Shifts: last N days (Rescaling lags ~2 days)
    'timezone': 'Africa/Nairobi',
    'operators_sheet': 'Operators',
    'shifts_sheet': 'Shifts',
    'max_shift_pages': 50,         # 200 shifts per page
    'deployment_days': 14,         # days back for deployments (1 = today only)
    'deployments_sheet': 'Deployments',
    'log_prefix': 'Log ',          # one tab per date: "Log 2026-12-01"
    'summary_sheet': 'Deployment summary',  # pivot-style: Day > Operator > devices + totals
    'summary_days': 14,            # days shown in the summary, newest first (1 = today only)
    'old_log_refresh_minutes': 60, # logs older than yesterday are rewritten at most this often
    'interval_minutes': 5,
}


class Rescaling:
    def __init__(self, username, password):
        self.username, self.password = username, password
        self.token = None
        self.s = requests.Session()

    def login(self):
        r = self.s.post(API + '/v1/access/sessions', timeout=30, json={
            'app': 'catalyst', 'username': self.username.strip().lower(), 'password': self.password})
        if not r.ok:
            raise RuntimeError(f'Login failed: {r.status_code} {r.text[:200]}')
        body = r.json()
        self.token = (body.get('data') or body)['session_token']

    def get(self, path, params):
        params = {k: v for k, v in params.items() if v not in ('', None)}
        for attempt in (1, 2):
            if not self.token:
                self.login()
            r = self.s.get(API + path, params=params, timeout=60,
                           headers={'authorization': 'Bearer ' + self.token})
            if r.status_code == 401 and attempt == 1:
                self.token = None  # expired -> log in again
                continue
            if not r.ok:
                raise RuntimeError(f'API {r.status_code} on {path}: {r.text[:200]}')
            body = r.json()
            return body['data'] if 'data' in body else body


def collect(api, cfg=CONFIG):
    """Fetch everything. Returns {tab_name: (header, rows)} plus which tabs are 'old logs'."""
    tz = ZoneInfo(cfg['timezone'])
    now = datetime.datetime.now(tz)
    today = now.strftime('%Y-%m-%d')
    synced = now.strftime('%Y-%m-%d %H:%M:%S')
    start = datetime.date.fromisoformat(today)
    days = [(start - datetime.timedelta(days=i)).isoformat() for i in range(cfg['days'])]
    scope = {'country': cfg['country'], 'team': cfg['team'], 'shift_operator': cfg['shift_operator']}
    tabs, old_logs = {}, set()

    # 1) Operators: one row per day per operator (days with no data are skipped)
    rows = []
    for d in days:
        bd = api.get('/v1/catalog/shifts/breakdown', {**scope, 'day': d, 'by': 'operator', 'period': cfg['period']})
        for r in bd.get('rows', []):
            v = r.get('values') or {}
            if not (v.get('shifts') or v.get('recorded_hours')):
                continue
            rows.append([synced, d, r.get('name'), r.get('key'), v.get('cameras'), v.get('shifts'),
                         v.get('recorded_hours'), v.get('approved_hours'), v.get('waiting_hours'),
                         v.get('refused_hours'), v.get('reviewed_hours'), v.get('yield')])
    tabs[cfg['operators_sheet']] = (['Synced at', 'Day', 'Operator', 'Operator ID', 'Cameras', 'Shifts',
        'Recorded h', 'Approved h', 'Waiting h', 'Refused h', 'Reviewed h', 'Yield'], rows)

    # 2) Shifts over the same date range (paginated)
    rows, cursor = [], None
    for _ in range(cfg['max_shift_pages']):
        p = {**scope, 'first_day': days[-1], 'last_day': days[0], 'period': cfg['period'],
             'sort': '-day', 'limit': 200}
        if cursor:
            p['cursor'] = cursor
        page = api.get('/v1/catalog/shifts', p)
        for s in page.get('shifts', []):
            v = s.get('values') or {}
            rows.append([synced, s.get('day'), s.get('operator') or '', s.get('device'), s.get('device_model'),
                         s.get('device_kind'), s.get('team_name'), s.get('country_code'),
                         s.get('declared_manager_name') or '', v.get('recorded_hours'), v.get('approved_hours'),
                         v.get('waiting_hours'), v.get('refused_hours'), v.get('yield'), s.get('id')])
        cursor = page.get('next_cursor')
        if not cursor:
            break
    tabs[cfg['shifts_sheet']] = (['Synced at', 'Day', 'Operator', 'Device', 'Device model', 'Device kind',
        'Team', 'Country', 'Manager', 'Recorded h', 'Approved h', 'Waiting h', 'Refused h', 'Yield',
        'Shift ID'], rows)

    # 3) Deployments per operator per day + one log tab per date
    dep_rows, per_day, log_summaries = [], [], {}
    for i in range(cfg['deployment_days']):
        d = (start - datetime.timedelta(days=i)).isoformat()
        dep = api.get('/v1/metrics/deployments',
                      {'country': cfg['country'], 'team': cfg['team'], 'day': d, 'limit': 500})
        ops = analyse_day(dep)
        if i < cfg['summary_days']:
            per_day.append((d, ops))
        names = {}
        for o in dep.get('operators', []):
            names[o['id']] = o['name']
            dep_rows.append([synced, d, o['name'], o['deployments'], o['id']])
        log = [[synced, x.get('day'), x.get('time'), names.get(x.get('operator_id'), x.get('operator_id')),
                x.get('device_serial'), x.get('business_name') or '', x.get('handed_over_at'), x.get('id')]
               for x in dep.get('deployments', [])]
        if log:
            name = cfg['log_prefix'] + d
            log_summaries[name] = build_summary([(d, ops)], synced)
            tabs[name] = (['Synced at', 'Day', 'Time', 'Operator', 'Device', 'Business',
                           'Handed over at (UTC)', 'Deployment ID'], log)
            if i >= 2:
                old_logs.add(name)
    tabs[cfg['deployments_sheet']] = (['Synced at', 'Day', 'Operator', 'Deployments', 'Operator ID'], dep_rows)

    # 4) Pivot-style summary: Day > Operator > devices deployed, day totals, grand total
    summary = build_summary(per_day, synced)
    summary['name'] = cfg['summary_sheet']
    return tabs, old_logs, summary, log_summaries


def analyse_day(dep):
    """Per operator: unique devices deployed that day, devices repeated by the same operator,
    and devices also deployed by a different operator that day."""
    seen, users = {}, {}
    for x in dep.get('deployments', []):
        k = (x.get('operator_id'), x.get('device_serial'))
        seen[k] = seen.get(k, 0) + 1
        users.setdefault(x.get('device_serial'), set()).add(x.get('operator_id'))
    names = {o['id']: o['name'] for o in dep.get('operators', [])}
    out = []
    for o in dep.get('operators', []):
        dup_devs = [dev for (op, dev), n in seen.items() if op == o['id'] and n > 1]
        extra = sum(seen[(o['id'], dev)] - 1 for dev in dup_devs)
        shared = [f"{dev} (with {', '.join(names.get(u, u) for u in us if u != o['id'])})"
                  for dev, us in users.items() if len(us) > 1 and o['id'] in us]
        # Rescaling's count includes repeats; count each repeated device once
        out.append({'name': o['name'], 'unique': o['deployments'] - extra,
                    'dups': extra, 'dup_devices': dup_devs, 'shared': shared})
    shared_count = sum(1 for us in users.values() if len(us) > 1)
    return out, shared_count


SUMMARY_HEADER = ['Day', 'Operator', 'Devices deployed', 'Duplicates', 'Shared devices']


def build_summary(per_day, synced):
    """per_day: [(day, (ops, shared_count) from analyse_day)]. Rows are 5 columns wide."""
    rows, total_rows, flag_rows, shared_rows, grand = [], [], [], [], 0   # *_rows = 1-based sheet rows
    for d, (ops, shared_count) in per_day:
        if not ops:
            continue
        day_total = day_dups = 0
        for j, o in enumerate(sorted(ops, key=lambda o: o['name'].lower())):
            dup = f"{o['dups']} ({', '.join(o['dup_devices'])})" if o['dups'] else ''
            rows.append([d if j == 0 else '', o['name'], o['unique'], dup, '; '.join(o['shared'])])
            if o['dups']:
                flag_rows.append(len(rows) + 1)
            elif o['shared']:
                shared_rows.append(len(rows) + 1)
            day_total += o['unique']
            day_dups += o['dups']
        rows.append([f'{d} Total', '', day_total, day_dups or '',
                     f'{shared_count} shared device(s)' if shared_count else ''])
        total_rows.append(len(rows) + 1)
        grand += day_total
    rows.append(['Grand Total', '', grand, '', ''])
    grand_row = len(rows) + 1
    rows.append(['', '', '', '', ''])
    rows.append([f'Synced at {synced}', '', '', '', ''])
    return {'header': SUMMARY_HEADER, 'rows': rows, 'total_rows': total_rows,
            'flag_rows': flag_rows, 'shared_rows': shared_rows, 'grand_row': grand_row}
