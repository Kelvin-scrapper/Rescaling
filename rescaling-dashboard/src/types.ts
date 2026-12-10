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
  // Footage the device recorded that day (null: none stored yet).
  recordedHours: number | null;
  approvedHours: number | null;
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

export interface PerformanceFigures {
  days: number;
  cameras: number; // camera-days: cameras with footage, added up over the days
  shifts: number;
  recordedHours: number;
  approvedHours: number;
  refusedHours: number;
  waitingHours: number;
  yield: number | null;
  hoursPerCamera: number | null;
}

export interface PerformanceOperator extends PerformanceFigures {
  operatorId: string;
  name: string;
  manager: string | null;
  previous: PerformanceFigures | null;
}

export interface PerformanceManager extends PerformanceFigures {
  name: string | null; // null: operators with no manager in Rescaling
  operators: number;
  onTarget: number;
  previous: PerformanceFigures | null;
}

export interface OperatorPerformanceResponse {
  target: number;
  days: (PerformanceFigures & { date: string })[];
}

export interface WorkerHours {
  workerId: string | null;
  name: string;
  monos: string[]; // usually one; a week can have several
  approvedHours: number;
  recordedHours: number;
  refusedHours: number;
  waitingHours: number;
  cameras: number;
  shifts: number;
  yield: number | null;
}

export interface OperatorWorkersResponse {
  from: string;
  to: string;
  workers: WorkerHours[];
}

export interface AllWorkersResponse {
  from: string;
  to: string;
  workers: (WorkerHours & { operatorId: string; operator: string; manager: string | null })[];
}

export interface PerformanceResponse {
  view: 'day' | 'week' | 7 | 14 | 30;
  target: number;
  lastDay: string | null;
  prevDate: string | null; // where the earlier / later arrows go
  nextDate: string | null;
  // Week view: each operator's approved hours per day.
  approvedByDay: { operatorId: string; day: string; approvedHours: number }[];
  // Day and week views: totals per day, or per week (date = its Monday).
  history: (PerformanceFigures & { date: string })[];
  from: string | null;
  to: string | null;
  prevFrom: string | null;
  prevTo: string | null;
  firstDay: string | null;
  comparable: boolean;
  totals: PerformanceFigures;
  previous: PerformanceFigures | null;
  managers: PerformanceManager[];
  operators: PerformanceOperator[];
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

export interface DeviceSearchResult {
  device: string;
  handovers: number;
  daysOut: number;
  lastDay: string;
}

export interface DeviceDeployment {
  id: string;
  day: string;
  time: string;
  handedOverAt: string;
  operatorId: string;
  operator: string;
  businessName: string | null;
}

export interface DeviceShift {
  id: string;
  day: string;
  operator: string | null;
  manager: string | null;
  recordedHours: number | null;
  approvedHours: number | null;
  refusedHours: number | null;
  waitingHours: number | null;
  yield: number | null;
}

export interface DeviceHistory {
  device: string;
  model: string | null;
  kind: string | null;
  footageError: string | null;
  totals: {
    handovers: number;
    daysDeployed: number;
    operators: number;
    firstDeployed: string | null;
    lastDeployed: string | null;
    shifts: number;
    recordedHours: number;
    approvedHours: number;
    refusedHours: number;
    yield: number | null;
    flaggedDays: number;
  };
  operators: { id: string; name: string; handovers: number; days: number; lastDay: string }[];
  timeline: {
    day: string;
    deployments: DeviceDeployment[];
    shifts: DeviceShift[];
    flags: { repeated: boolean; sharedDeploy: boolean; operatorMismatch: boolean };
  }[];
}

export interface EmptySummary {
  rangeDays: number;
  from: string;
  minHours: number;
  processedThrough: string | null;
  footageFrom: string | null;
  days: { day: string; logged: number; withFootage: number; empty: number; total: number | null; pending: boolean }[];
  operators: { id: string; name: string; deployments: number; empty: number; rate: number }[];
  devices: { device: string; emptyDays: number; daysOut: number; lastEmpty: string; operators: string[] }[];
}

export interface EmptyDay {
  day: string;
  pending: boolean;
  processedThrough: string | null;
  rows: { id: string; time: string; device: string; operatorId: string; operator: string; lastFootageBefore: string | null }[];
}

export interface CamerasOut {
  today: string;
  processedThrough: string | null;
  footageFrom: string | null;
  cameras: { device: string; lastDeployed: string; time: string; operatorId: string; operator: string; lastFootage: string | null; daysOut: number }[];
  operators: {
    id: string;
    name: string;
    reportsTo: string | null;
    handovers: number | null;
    outNow: number | null;
    outMedianDays: number | null;
    back: number | null;
    backMedianDays: number | null;
    notBack: number | null;
    lastHeardAt: string | null;
    outOfTouch: boolean;
    daysSinceHeard: number | null;
  }[];
}

export interface CardDay {
  day: string;
  uploaded: number;
  uploading: number;
  incomplete: number;
  mismatch: number;
  other: number;
  problemRecordedHours: number;
  problemApprovedHours: number;
  ageDays: number;
}

export interface CardUploads {
  rangeDays: number;
  today: string;
  days: CardDay[];
  totals: { uploaded: number; uploading: number; stuckUploading: number; incomplete: number; mismatch: number; problemRecordedHours: number };
}

// ---------- Clips (one mono, one day) ----------
export type ClipOutcome = 'approved' | 'not_worn' | 'bad_video' | 'waiting';

export interface Clip {
  id: string;
  order: number;
  seconds: number;
  outcome: ClipOutcome | string;
  reason: string | null;
  refusal: string | null;
  capturedAt: string | null;
  video: string | null;
  stream: string | null; // H.264 conversion via our API
  still: string | null;
}

export interface ClipShift {
  id: string;
  operator: string | null;
  manager: string | null;
  recordedHours: number | null;
  approvedHours: number | null;
  refusedHours: number | null;
  waitingHours: number | null;
  yield: number | null;
  clips: Clip[];
  rejections: { outcome: string; reason: string | null; refusal: string | null; clips: number; hours: number }[];
}

export interface DeviceClips {
  device: string;
  day: string;
  outcomes: { key: string; label: string }[];
  shifts: ClipShift[];
}

export interface OperatorMono {
  device: string;
  shifts: number;
  recordedHours: number | null;
  approvedHours: number | null;
  refusedHours: number | null;
}
