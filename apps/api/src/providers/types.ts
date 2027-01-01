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
  hasCredential: boolean;
  label: string | null;
  lastVerifiedAt: Date | null;
  /** Names the directory of a Codex login. Null for one from before there could be several. */
  loginId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ProviderCredentialRecord = {
  encryptedBlob: string;
  storageMode: "DB_ENCRYPTED" | "LOCAL_SECRET_DIR";
};

export type ProviderAccountChanges = {
  credential?: ProviderCredentialRecord;
  displayName?: string | null;
  label?: string | null;
  status?: ProviderConnectionStatus;
};

export type ProviderAccountStore = {
  /** Oldest first, so that the first account of an agent stays its default. */
  listForUser(userId: string): Promise<ProviderAccountRecord[]>;
  create(
    userId: string,
    account: ProviderAccountChanges & {
      authMode: ProviderAuthMode;
      provider: AiProvider;
      status: ProviderConnectionStatus;
    }
  ): Promise<ProviderAccountRecord>;
  /** Returns null when the user has no such account. */
  update(
    userId: string,
    accountId: string,
    changes: ProviderAccountChanges
  ): Promise<ProviderAccountRecord | null>;
  remove(userId: string, accountId: string): Promise<void>;
  getCredential(
    userId: string,
    accountId: string
  ): Promise<ProviderCredentialRecord | null>;
};
