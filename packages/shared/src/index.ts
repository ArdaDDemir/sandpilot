export type ServiceName = "api" | "runner";

export type HealthResponse = {
  status: "ok";
  service: ServiceName;
};

export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
};

export type AuthResponse = {
  user: AuthUser;
};

export type AuthErrorResponse = {
  error: string;
};
