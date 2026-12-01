import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { randomUUID } from "node:crypto";

export function apiError(error: unknown, fallback = "Não foi possível concluir a operação.") {
  if (error instanceof ZodError) return NextResponse.json({ error: "Dados inválidos.", details: error.issues.map(issue => ({ field: issue.path.join(".") || "formulário", message: issue.message })) }, { status: 422 });
  if (error instanceof Error && error.message === "UNAUTHORIZED") {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  if (error instanceof Error && error.message === "FORBIDDEN") {
    return NextResponse.json({ error: "Acesso não autorizado para este perfil." }, { status: 403 });
  }
  if (error instanceof Error && error.message === "PLATFORM_ACCESS_REQUIRED") {
    return NextResponse.json({ error: "Acesso restrito à administração da plataforma." }, { status: 403 });
  }
  if (error instanceof Error && error.message === "TENANT_ACCESS_DENIED") {
    return NextResponse.json({ error: "Você não possui vínculo ativo com esta organização." }, { status: 403 });
  }
  if (error instanceof Error && error.message === "TENANT_MEMBERSHIP_REQUIRED") {
    return NextResponse.json({ error: "O usuário ainda não possui vínculo com uma organização." }, { status: 403 });
  }
  if (error instanceof Error && error.message === "TENANT_SELECTION_REQUIRED") {
    return NextResponse.json({ error: "Selecione uma organização para continuar." }, { status: 409 });
  }
  if (error instanceof Error && error.message === "SUBSCRIPTION_USER_LIMIT") {
    return NextResponse.json({ error: "O limite de usuários desta organização foi atingido." }, { status: 403 });
  }
  if (error instanceof Error && error.message === "SUBSCRIPTION_MODULE_LOCKED") {
    return NextResponse.json({ error: "Este módulo não está disponível no plano desta organização." }, { status: 403 });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ error: "O registro informado já existe." }, { status: 409 });
    if (error.code === "P2025") return NextResponse.json({ error: "Registro não encontrado." }, { status: 404 });
    if (error.code === "P2003") return NextResponse.json({ error: "A operação viola uma referência existente." }, { status: 409 });
  }
  const requestId = randomUUID();
  const unavailableCodes = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);
  const prismaCode = error instanceof Prisma.PrismaClientKnownRequestError
    ? error.code
    : error instanceof Prisma.PrismaClientInitializationError
      ? error.errorCode || "INITIALIZATION_ERROR"
      : undefined;
  const status = prismaCode && unavailableCodes.has(prismaCode) ? 503 : 500;
  const safeMeta: Record<string, string | string[]> = {};
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    for (const key of ["modelName", "target", "field_name", "constraint", "relation_name", "column_name"]) {
      const value = error.meta?.[key];
      if (typeof value === "string") safeMeta[key] = value.slice(0, 160);
      else if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
        safeMeta[key] = value.slice(0, 12).map((item) => item.slice(0, 80));
      }
    }
  }

  console.error(JSON.stringify({
    level: "error",
    event: "api_exception",
    requestId,
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "unknown",
    errorName: error instanceof Error ? error.name : typeof error,
    ...(error instanceof TypeError ? {
      errorMessage: error.message.slice(0, 240),
      stackFrames: (error.stack || "").split("\n").slice(1, 5).map((frame) => frame.trim().slice(0, 240)),
    } : {}),
    status,
    ...(prismaCode ? { prismaCode } : {}),
    ...(error instanceof Prisma.PrismaClientKnownRequestError ? { clientVersion: error.clientVersion } : {}),
    ...(error instanceof Prisma.PrismaClientInitializationError ? { clientVersion: error.clientVersion } : {}),
    ...(Object.keys(safeMeta).length ? { prismaMeta: safeMeta } : {}),
  }));

  if (process.env.NODE_ENV !== "production" && error instanceof Error) {
    return NextResponse.json({ error: fallback, detail: error.message, requestId }, { status });
  }
  return NextResponse.json({ error: fallback, requestId }, { status });
}
