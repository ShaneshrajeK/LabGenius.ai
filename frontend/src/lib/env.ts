export type PublicAppEnv = "development" | "staging" | "production" | "test";

export interface PublicFrontendEnv {
  appEnv: PublicAppEnv;
  apiBaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKeyConfigured: boolean;
}

const VALID_ENVS = new Set<PublicAppEnv>(["development", "staging", "production", "test"]);

export function getPublicEnv(): PublicFrontendEnv {
  const rawEnv = process.env.NEXT_PUBLIC_APP_ENV ?? "development";
  const appEnv: PublicAppEnv = VALID_ENVS.has(rawEnv as PublicAppEnv)
    ? (rawEnv as PublicAppEnv)
    : "development";

  const rawApiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";
  const apiBaseUrl = rawApiBase.replace(/\/+$/, "");

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

  return {
    appEnv,
    apiBaseUrl,
    supabaseUrl,
    supabaseAnonKeyConfigured:
      supabaseAnonKey.length > 0 && !supabaseAnonKey.includes("<SUPABASE_PUBLIC_ANON_KEY>"),
  };
}
