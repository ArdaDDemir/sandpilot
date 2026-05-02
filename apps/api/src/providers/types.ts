import type {
  AiProvider,
  ProviderAuthMode,
  ProviderConnectionStatus
} from "@sandpilot/shared";

export type ProviderAccountRecord = {
  id: string;
  userId: string;
  provider: AiProvider;
  status: ProviderConnectionStatus;
  authMode: ProviderAuthMode;
  displayName: string | null;
  lastVerifiedAt: Date | null;
  hasCredential: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ProviderAccountStore = {
  listForUser(userId: string): Promise<ProviderAccountRecord[]>;
  startConnect(
    userId: string,
    provider: AiProvider,
    authMode: ProviderAuthMode
  ): Promise<ProviderAccountRecord>;
  disconnect(
    userId: string,
    provider: AiProvider
  ): Promise<ProviderAccountRecord>;
  updateStatus(
    userId: string,
    provider: AiProvider,
    status: ProviderConnectionStatus
  ): Promise<ProviderAccountRecord>;
};
