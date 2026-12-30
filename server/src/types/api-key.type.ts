export interface ApiKey {
  id: string;
  master: boolean;
  active: boolean;
  developer: string;
  discordId: string;
  application: string;
  createdAt: Date;
}
