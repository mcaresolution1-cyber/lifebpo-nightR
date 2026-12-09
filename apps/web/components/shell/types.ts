import type { CustomStatusDTO } from "@teamhub/core/realtime-types";
import type { Role } from "@teamhub/db";

export interface ShellWorkspace {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  role: Role;
}

export interface ShellMember {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  jobTags: string[];
  customStatus: CustomStatusDTO | null;
}

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export interface ShellPermissions {
  invite: boolean;
  inviteGuest: boolean;
  manageMembers: boolean;
  createWorkspace: boolean;
  createPublicChannel: boolean;
  createPrivateChannel: boolean;
  /** Group chats with several people; one-to-one messages are open to everyone. */
  startGroup: boolean;
  postAnnouncements: boolean;
  /** Operations pages: shifts and attendance, team leaderboards. */
  attendance: boolean;
  leaderboard: boolean;
  /** Invited to the Closer CRM (hidden from everyone else). */
  crm: boolean;
  /** Request forms with approval steps. */
  workflows: boolean;
  /** First admin console page I may open, or null. */
  adminHref: string | null;
}
