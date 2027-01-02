import type { AuthUser } from "@sandpilot/shared";

export type AuthUserRecord = AuthUser & {
  passwordHash: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateUserInput = {
  email: string;
  name: string | null;
  passwordHash: string;
};

export type AuthUserStore = {
  createUser(input: CreateUserInput): Promise<AuthUserRecord>;
  /** Logins that end stay refused for as long as their cookie would be valid. */
  endSession?(sessionId: string): Promise<void>;
  hasSessionEnded?(sessionId: string): Promise<boolean>;
  createInitialUser?(input: CreateUserInput): Promise<AuthUserRecord | null>;
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  findUserById(id: string): Promise<AuthUserRecord | null>;
};
