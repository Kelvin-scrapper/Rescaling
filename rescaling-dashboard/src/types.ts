export type UserRole = 'Admin' | 'Viewer';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
}

export interface DayRow {
  day: string;
  total: number;
  syncedAt: string;
  operators: number;
  devices: number;
  duplicates: number;
  shared: number;
  logged: number;
  complete: boolean;
}

export interface MatrixCell {
  devices: number;
  duplicates: number;
  shared: number;
}

export interface MatrixOperator {
  id: string;
  name: string;
  cells: Record<string, MatrixCell>;
  total: number;
  activeDays: number;
  avgPerDay: number;
}

export interface Matrix {
  days: string[];
  operators: MatrixOperator[];
  dayTotals: Record<string, number>;
  grandTotal: number;
}

export interface OperatorSummary {
  id: string;
  name: string;
  raw: number;
  devices: number;
  duplicates: { device: string; times: number }[];
  shared: { device: string; with: string[] }[];
}

export interface DaySummary {
  day: string;
  total: number;
  logged: number;
  complete: boolean;
  syncedAt: string | null;
  uniqueDevices: number;
  duplicatePairs: number;
  flaggedHandovers: number;
  operators: OperatorSummary[];
}

export interface LogRow {
  id: string;
  time: string;
  handedOverAt: string;
  device: string;
  businessName: string | null;
  operatorId: string;
  operator: string;
  sameOperatorCount: number;
  sharedWith: string[] | null;
}

export interface ShiftOperator {
  day: string;
  operatorId: string;
  name: string;
  cameras: number | null;
  shifts: number | null;
  recordedHours: number | null;
  approvedHours: number | null;
  waitingHours: number | null;
  refusedHours: number | null;
  reviewedHours: number | null;
  yield: number | null;
}

export interface ShiftsResponse {
  day: string | null;
  days: { day: string; shifts: number; recorded: number; approved: number }[];
  operators: ShiftOperator[];
}

export interface SyncRun {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean | null;
  message: string | null;
}

export interface SyncStatus {
  last: SyncRun | null;
  lastOk: SyncRun | null;
  scope: { country: string; team: string; timezone: string; syncMinutes: number };
}

export interface OperatorListItem {
  id: string;
  name: string;
  handovers: number;
  activeDays: number;
}

export interface OperatorDay {
  day: string;
  devices: number;
  handovers: number;
  duplicates: number;
  shared: number;
  partial: boolean;
}

export interface TrackedDevice {
  device: string;
  handovers: number;
  daysOut: number;
  firstDay: string;
  lastDay: string;
  repeated: boolean;
  shared: boolean;
  days: { day: string; handovers: number; sharedWith: string[] | null }[];
}

export interface OperatorHistory {
  operator: { id: string; name: string };
  from: string;
  rangeDays: number;
  days: OperatorDay[];
  devices: TrackedDevice[];
  totals: {
    devices: number;
    handovers: number;
    uniqueDevices: number;
    activeDays: number;
    duplicates: number;
    shared: number;
  };
}

export interface Account {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  active: boolean;
  deactivatedAt: string | null;
  lastLoginAt: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  userId: number | null;
  userEmail: string | null;
  userName: string | null;
  action: string;
  detail: string | null;
  ip: string | null;
}
