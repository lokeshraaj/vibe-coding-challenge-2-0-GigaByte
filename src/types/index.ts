export type UserRole =
  | 'PLATFORM_ADMIN'
  | 'SUPER_ADMIN'
  | 'ACADEMY_OWNER'
  | 'COACH'
  | 'SCOUT'
  | 'PLAYER';

export type AcademyStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | 'BLOCKED';
export type UserStatus = 'ACTIVE' | 'PENDING' | 'INVITED' | 'DEACTIVATED' | 'BLOCKED';
export type PlayerStatus = 'ACTIVE' | 'INJURED' | 'DEACTIVATED' | 'BLOCKED';
export type SessionStatus = 'OPEN' | 'CLOSED';
export type AttendanceStatus = 'PRESENT' | 'ABSENT';
export type MatchResult = 'WON' | 'LOST' | 'DRAW' | 'ABANDONED';
export type EligibilityStatus = 'READY' | 'NOT_READY';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
export type ComplaintStatus = 'OPEN' | 'UNDER_REVIEW' | 'ACTION_REQUIRED' | 'RESOLVED' | 'REJECTED';

export interface LocationData {
  address?: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string;
}

export interface IAcademy {
  _id: string;
  name: string;
  slug: string;
  logo?: string;
  description?: string;
  location: LocationData;
  contactEmail: string;
  contactPhone: string;
  ownerId: string;
  status: AcademyStatus;
  createdAt: string;
  updatedAt: string;
}

export interface IUser {
  _id: string;
  academyId?: string;
  role: UserRole;
  name: string;
  email: string;
  passwordHash?: string;
  status: UserStatus;
  coachId?: string;
  playerId?: string;
  metadata?: {
    phone?: string;
    avatarUrl?: string;
    lastLoginAt?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ICoach {
  _id: string;
  academyId: string;
  userId: string;
  coachCode?: string;
  name?: string;
  email?: string;
  phone?: string;
  sport: string;
  assignedSports?: string[];
  specialization?: string;
  experienceYears?: number;
  bio?: string;
  assignedScoutId?: string;
  accountStatus?: 'PENDING' | 'ACTIVE' | 'INACTIVE';
  status: 'ACTIVE' | 'INACTIVE';
  activatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IScout {
  _id: string;
  academyId: string;
  userId: string;
  name?: string;
  email?: string;
  assignedCoachId: string;
  sport?: string;
  organization?: string;
  experienceYears?: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export interface IPlayer {
  _id: string;
  academyId: string;
  coachId: string;
  userId?: string;
  playerCode: string;
  name: string;
  dateOfBirth: string;
  age?: number;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  sport: string;
  position: string;
  photoUrl?: string;
  enrollmentDate: string;
  contact?: {
    phone?: string;
    email?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
  };
  status: PlayerStatus;
  accountStatus?: 'PENDING' | 'ACTIVE' | 'INACTIVE';
  activatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IPracticeSession {
  _id: string;
  academyId: string;
  coachId: string;
  sport: string;
  date: string;
  title?: string;
  timeSlot?: {
    startTime: string;
    endTime: string;
  };
  status: SessionStatus;
  closedAt?: string;
  closedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IAttendance {
  _id: string;
  academyId: string;
  coachId: string;
  sessionId: string;
  playerId: string;
  status: AttendanceStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IMatch {
  _id: string;
  academyId: string;
  coachId: string;
  sessionId: string;
  date: string;
  sport: string;
  opponentName: string;
  venue?: string;
  scoreLabel: string; // e.g. "Goals", "Runs", "Points"
  academyTeamScore: number;
  opponentScore: number;
  result: MatchResult;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IMatchParticipant {
  _id: string;
  academyId: string;
  matchId: string;
  playerId: string;
  score: number;
  minutesPlayed?: number;
  performanceNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IInvitation {
  _id: string;
  academyId: string;
  email: string;
  role: 'COACH' | 'SCOUT' | 'PLAYER';
  token: string;
  coachId?: string;
  sport?: string;
  invitedBy: string;
  expiresAt: string;
  status: InvitationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface IAuditLog {
  _id: string;
  academyId?: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  createdAt: string;
}

export interface IEligibilityCalculation {
  playerId: string;
  playerName: string;
  sport: string;
  position: string;
  enrollmentDate: string;
  totalClosedSessions: number;
  presentSessions: number;
  absentSessions: number;
  attendancePercentage: number;
  matchesPlayed: number;
  totalScore: number;
  averageScore: number;
  status: EligibilityStatus;
  reasons: string[];
  isAttendanceMet: boolean;
  isMatchesMet: boolean;
}

export interface AuthSessionPayload {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  academyId?: string;
  coachId?: string;
  playerId?: string;
  sport?: string;
  iat?: number;
  exp?: number;
}

export interface IComplaint {
  _id: string;
  reporterId: string;
  reporterRole: UserRole;
  targetType: 'USER' | 'ACADEMY' | 'COACH' | 'PLAYER' | 'MATCH' | 'OTHER';
  targetId: string;
  targetName?: string;
  academyId?: string;
  subject: string;
  category: 'CONDUCT' | 'ATTENDANCE_FRAUD' | 'UNAUTHORIZED_ACCESS' | 'MATCH_DISPUTE' | 'SAFETY' | 'OTHER';
  description: string;
  evidenceUrls?: string[];
  status: ComplaintStatus;
  internalNotes?: string;
  assignedAdminId?: string;
  resolvedAt?: string;
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IPlatformSettings {
  supportedSports: Array<{
    code: string;
    name: string;
    active: boolean;
    defaultScoreLabel: string;
  }>;
  registrationControls: {
    allowAcademyRegistration: boolean;
    allowCoachRegistration: boolean;
    allowPlayerRegistration: boolean;
    requireApproval: boolean;
  };
  platformControls: {
    maintenanceMode: boolean;
    maintenanceMessage: string;
    announcementBanner: {
      active: boolean;
      message: string;
      level: 'INFO' | 'WARNING' | 'ALERT';
    };
  };
}

export interface IAnnouncement {
  _id: string;
  title: string;
  content: string;
  category: 'GENERAL' | 'MAINTENANCE' | 'FEATURE' | 'ALERT';
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  targetAudience: 'ALL' | 'ACADEMY_OWNERS' | 'COACHES' | 'PLAYERS' | 'SCOUTS';
  targetAcademyIds?: string[];
  createdBy: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type TrialSquadStatus = 'DRAFT' | 'LOCKED';

export interface ITrialSquadPlayerSnapshot {
  playerId: string;
  athleteKey?: string;
  playerCode: string;
  playerName: string;
  position: string;
  attendancePercentage: number;
  matchesPlayed: number;
  averageScore: number | null;
  hasRecordedScore: boolean;
  rank: number;
  selectedManually: boolean;
  selectedAt: string;
}

export interface ITrialSquad {
  id: string;
  academyId: string;
  coachId: string;
  sport: string;
  trialDate: string;
  title?: string;
  status: TrialSquadStatus;
  requiredCount: number;
  actualCount: number;
  isShort: boolean;
  shortageReason?: string;
  autoSelectedPlayers: ITrialSquadPlayerSnapshot[];
  selectedPlayers: ITrialSquadPlayerSnapshot[];
  isManuallyModified: boolean;
  lockedAt?: string | null;
  lockedBy?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface IPlayerTrialResult {
  squadId: string;
  title?: string;
  sport: string;
  trialDate: string;
  squadStatus: TrialSquadStatus;
  result: 'IN' | 'OUT';
  playerAverageScore: number | null;
  hasRecordedScore: boolean;
  eligibilityStatus: EligibilityStatus;
  lockedAt?: string | null;
}
