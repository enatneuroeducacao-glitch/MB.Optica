import "server-only";
import { cookies } from "next/headers";
import { createHash, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { db } from "@/lib/db";
import { effectivePermissions, hasPermission, PERMISSION_GROUPS } from "@/lib/permissions";
import { enforceSubscriptionAccess } from "@/lib/subscription";

export const AUTH_COOKIE = "mb_optica_session";
const SESSION_HOURS = 12;

type SessionPayload = JWTPayload & { userId: string; role: string; version: number; permissions?: Record<string, boolean>; mustChangePassword?: boolean };

function secretKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must be configured with at least 32 characters.");
  }
  return new TextEncoder().encode(secret);
}

export async function createSession(user: { id: string; role: string; sessionVersion: number; permissions?: unknown; mustChangePassword?: boolean }) {
  const permissions = effectivePermissions(user.role, user.permissions);
  return new SignJWT({ userId: user.id, role: user.role, version: user.sessionVersion, permissions, mustChangePassword: user.mustChangePassword === true })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secretKey());
}

export async function verifySessionToken(token: string) {
  const result = await jwtVerify<SessionPayload>(token, secretKey(), { algorithms: ["HS256"] });
  return result.payload;
}

export async function getCurrentUser() {
  const token = (await cookies()).get(AUTH_COOKIE)?.value;
  if (!token) return null;

  const key = secretKey();
  let payload: SessionPayload;
  try {
    const verified = await jwtVerify<SessionPayload>(token, key, { algorithms: ["HS256"] });
    payload = verified.payload;
  } catch {
    // Invalid, expired or malformed tokens are authentication failures.
    // Database/configuration failures are deliberately not swallowed here.
    return null;
  }
  if (!payload.userId || typeof payload.version !== "number") return null;

  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, name: true, email: true, mbEmail: true, role: true, active: true, mustChangePassword: true, sessionVersion: true, permissions: true },
  });
  if (!user || !user.active || user.sessionVersion !== payload.version) return null;
  return { id: user.id, name: user.name, email: user.email, mbEmail: user.mbEmail, role: user.role, active: user.active, mustChangePassword: user.mustChangePassword, permissions: effectivePermissions(user.role, user.permissions) };
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  await enforceSubscriptionAccess();
  return user;
}

export async function requireRole(roles: string[]) {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw new Error("FORBIDDEN");
  return user;
}

export async function requirePermission(permission: string) {
  const user = await requireUser();
  if (!hasPermission(user.role, user.permissions, permission)) throw new Error("FORBIDDEN");
  return user;
}

export async function requireRoleAndPermission(roles: string[], permission: string) {
  const user = await requireRole(roles);
  if (!hasPermission(user.role, user.permissions, permission)) throw new Error("FORBIDDEN");
  return user;
}

export function hashToken(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function permissionAllowed(permissions: unknown, key: string) {
  if (!PERMISSION_GROUPS.includes(key) || !permissions || typeof permissions !== "object" || Array.isArray(permissions)) return false;
  return (permissions as Record<string, unknown>)[key] === true;
}
