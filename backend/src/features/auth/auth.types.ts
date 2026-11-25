/** Client-safe profile fields shared by the HTTP and realtime APIs. */
export interface PublicPlayer {
  id: string;
  displayName: string;
  avatar: string;
  role: string;
  isClaimed: boolean;
  username: string | null;
  /**
   * Study participants only (P001…). Optional because a profile kept by an open
   * connection from before this field existed does not carry it.
   */
  participantCode?: string | null;
  /** 4, 5 or 6 for a study participant. */
  yearGroup?: number | null;
}

export interface AuthResult {
  player: PublicPlayer;
  token: string;
}
