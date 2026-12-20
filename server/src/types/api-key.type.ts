export interface ApiKey {
  id: string;
  master: boolean;
  active: boolean;
  developer: string;
  discordId: string | null;
  application: string;
  createdAt: Date | null;
}
