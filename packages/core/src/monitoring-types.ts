/**
 * Transparent activity monitoring: types and the consent terms, shared by the server and the browser (client-safe).
 * Monitoring is disclosed: people see everything captured about them, and every view of it by someone else.
 */

export type ConsentState = "not_required" | "needed" | "agreed" | "declined" | "withdrawn";

export type RawAccessReasonName = "PERFORMANCE_REVIEW" | "DISPUTE" | "INVESTIGATION" | "OTHER";

export const RAW_ACCESS_REASON_LABEL: Record<RawAccessReasonName, string> = {
  PERFORMANCE_REVIEW: "Performance review",
  DISPUTE: "Dispute",
  INVESTIGATION: "Investigation",
  OTHER: "Other",
};

export interface MonitoringPolicyDTO {
  enabled: boolean;
  captureMinutes: number;
  idleMinutes: number;
  retentionDays: number;
  rawAccessLeads: boolean;
  rawAccessAdmins: boolean;
  monitoredRoles: string[];
  termsVersion: number;
  updatedAt: string;
}

/** Why capture is not running right now (null when it is). */
export type NotCapturingReason = "disabled" | "not_monitored" | "no_consent" | "clocked_out" | "on_break" | "encryption_off";

export interface MonitoringStateDTO {
  policy: MonitoringPolicyDTO;
  /** Whether monitoring applies to me at all (policy on and my role is monitored). */
  monitored: boolean;
  consent: ConsentState;
  consentAt: string | null;
  /** Capture (screenshots and activity) should be running now. */
  capturing: boolean;
  notCapturing: NotCapturingReason | null;
  attendanceId: string | null;
  lastScreenshotAt: string | null;
}

export interface ActivityShotDTO {
  id: string;
  capturedAt: string;
  surface: string;
  deleteAfter: string;
}

export interface ActivityHourDTO {
  hour: string;
  activeMinutes: number;
  idleMinutes: number;
  unsharedMinutes: number;
}

export interface ViewRecordDTO {
  grantId: string;
  viewer: string;
  subject: string;
  reason: RawAccessReasonName;
  details: string;
  from: string;
  to: string;
  at: string;
  expiresAt: string;
  screenshotsOpened: number;
}

export interface MyActivityDTO {
  day: string;
  timeZone: string;
  shots: ActivityShotDTO[];
  hours: ActivityHourDTO[];
  activeMinutes: number;
  idleMinutes: number;
  unsharedMinutes: number;
  /** Active share of active + idle time, 0-100; null without data. */
  score: number | null;
  viewedBy: ViewRecordDTO[];
  retentionDays: number;
}

export interface ActivityReportRowDTO {
  userId: string;
  name: string;
  consent: ConsentState;
  workedMinutes: number;
  activeMinutes: number;
  idleMinutes: number;
  unsharedMinutes: number;
  score: number | null;
  breaksOverLimit: number;
  lateDays: number;
}

export interface ConsentRowDTO {
  userId: string;
  name: string;
  role: string;
  consent: ConsentState;
  at: string | null;
}

/** What people are told before they agree. Kept in one place so the consent screen and the record match. */
export function monitoringTerms(
  p: Pick<MonitoringPolicyDTO, "captureMinutes" | "idleMinutes" | "retentionDays" | "rawAccessLeads" | "rawAccessAdmins">,
) {
  const viewers = [
    "the workspace owner",
    ...(p.rawAccessAdmins ? ["admins"] : []),
    ...(p.rawAccessLeads ? ["your team lead or manager"] : []),
  ];
  return {
    captured: [
      `A screenshot of the screen you share, every ${p.captureMinutes} minutes, only while you are clocked in and not on a break.`,
      `Whether you are active or idle (no keyboard or mouse use for ${p.idleMinutes} minutes), counted per hour. Where your browser allows idle detection, this covers your whole computer; otherwise only activity in TeamHub counts.`,
      "Whether your screen is being shared while you are clocked in.",
    ],
    notCaptured: [
      "No keystrokes, clipboard, webcam, microphone or page contents are ever recorded.",
      "Browsers do not reveal which apps or windows you use, so their names are not recorded.",
      "Nothing is captured when you are clocked out or on a break, and nothing is captured without the banner at the top of the screen.",
    ],
    access: [
      "You can see all your own screenshots and activity in My Activity at any time.",
      "Team leads and admins see your attendance and activity percentages, not your screenshots.",
      `Screenshots can be opened by ${viewers.join(", ")} only for a stated reason (for example a performance review or a dispute). Every time, you can see who opened them, when and why.`,
    ],
    retention: `Screenshots are deleted automatically after ${p.retentionDays} days. Hourly active and idle totals are kept with your attendance.`,
    choice:
      "If you do not agree, you can still clock in and your attendance is recorded, but nothing is captured and your manager sees that you declined. You can change your decision or withdraw consent at any time in My Activity.",
  };
}
