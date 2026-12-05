import { SignJWT, jwtVerify } from "jose";
import { AuthSessionPayload } from "@/types";

export function getRuntimeAuthSecret(): string {
  const envSecret = process.env.JWT_SECRET || process.env.AUTH_SECRET;
  if (envSecret && envSecret.trim()) {
    return envSecret;
  }
  const g = globalThis as unknown as { __athlixRuntimeSecret?: string };
  if (!g.__athlixRuntimeSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    g.__athlixRuntimeSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return g.__athlixRuntimeSecret;
}

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(getRuntimeAuthSecret());
}

export const AUTH_COOKIE_NAME = "athlix_session";
export const TOKEN_EXPIRY_SECONDS = 7 * 24 * 60 * 60; // 7 days

export async function signSessionToken(payload: AuthSessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_EXPIRY_SECONDS}s`)
    .sign(getSecretKey());
}

export async function verifySessionToken(token: string): Promise<AuthSessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey());
    return payload as unknown as AuthSessionPayload;
  } catch {
    return null;
  }
}
