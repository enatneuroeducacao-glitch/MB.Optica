import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireTenantRole } from "@/lib/tenant-auth";
import { apiError } from "@/lib/api-error";

const schema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(160).optional(),
  mbEmail: z.string().trim().email().max(160).optional().or(z.literal("")),
  role: z.enum(["ADMIN", "GERENTE", "VENDEDOR", "FINANCEIRO", "LABORATORIO"]).optional(),
  active: z.boolean().optional(),
  permissions: z.record(z.string(), z.boolean()).optional(),
  password: z.string().min(8).max(200).optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const tenant = await requireTenantRole(["ADMIN"]);
    const { id } = await params;
    const body = schema.parse(await request.json());

    if (tenant.userId === id && (body.active === false || (body.role && body.role !== "ADMIN"))) {
      return NextResponse.json({ error: "O administrador atual não pode remover o próprio acesso administrativo." }, { status: 409 });
    }

    const updated = await db.$transaction(async (tx) => {
      const membership = await tx.organizationMembership.findUnique({
        where: { organizationId_userId: { organizationId: tenant.organizationId, userId: id } },
        include: { user: true },
      });
      if (!membership || !membership.user) throw new Error("USER_NOT_FOUND");

      const nextRole = body.role ?? membership.role;
      const nextActive = body.active ?? membership.active;
      if (membership.role === "ADMIN" && (nextRole !== "ADMIN" || !nextActive)) {
        const activeAdmins = await tx.organizationMembership.count({
          where: { organizationId: tenant.organizationId, role: "ADMIN", active: true, user: { active: true } },
        });
        if (activeAdmins <= 1) throw new Error("LAST_ADMIN");
      }

      const passwordHash = body.password ? await bcrypt.hash(body.password, 12) : undefined;
      const user = await tx.user.update({
        where: { id },
        data: {
          name: body.name,
          email: body.email?.toLowerCase(),
          mbEmail: body.mbEmail?.trim().toLowerCase() || null,
          role: body.role,
          passwordHash,
          mustChangePassword: body.password && tenant.userId !== id ? true : undefined,
          permissions: body.permissions,
          ...(body.password || body.active !== undefined || body.role || body.permissions ? { sessionVersion: { increment: 1 } } : {}),
        },
        select: { id: true, name: true, email: true, mbEmail: true, role: true, active: true, lastLoginAt: true, createdAt: true, permissions: true, mustChangePassword: true },
      });

      await tx.organizationMembership.update({
        where: { id: membership.id },
        data: {
          role: body.role,
          active: body.active,
          permissions: body.permissions,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "USER_UPDATED",
          entity: "User",
          entityId: id,
          userId: tenant.userId,
          metadata: {
            organizationId: tenant.organizationId,
            fields: Object.keys(body),
            passwordChanged: Boolean(body.password),
            roleChanged: Boolean(body.role),
            activeChanged: body.active !== undefined,
            permissionsChanged: body.permissions !== undefined,
          },
        },
      });
      return { ...user, role: nextRole, active: nextActive, permissions: body.permissions ?? membership.permissions };
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Dados de usuário inválidos." }, { status: 422 });
    if (error instanceof Error && error.message === "USER_NOT_FOUND") return NextResponse.json({ error: "Usuário não encontrado nesta organização." }, { status: 404 });
    if (error instanceof Error && error.message === "LAST_ADMIN") return NextResponse.json({ error: "A organização precisa manter pelo menos um administrador ativo." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "O e-mail informado já está em uso." }, { status: 409 });
    return apiError(error, "Não foi possível atualizar o usuário.");
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const tenant = await requireTenantRole(["ADMIN"]);
    const { id } = await params;

    if (tenant.userId === id) {
      return NextResponse.json({ error: "O administrador atual não pode remover o próprio acesso." }, { status: 409 });
    }

    await db.$transaction(async (tx) => {
      const membership = await tx.organizationMembership.findUnique({
        where: { organizationId_userId: { organizationId: tenant.organizationId, userId: id } },
        include: { user: true },
      });
      if (!membership || !membership.user) throw new Error("USER_NOT_FOUND");

      if (membership.role === "ADMIN" && membership.active) {
        const activeAdmins = await tx.organizationMembership.count({
          where: { organizationId: tenant.organizationId, role: "ADMIN", active: true, user: { active: true } },
        });
        if (activeAdmins <= 1) throw new Error("LAST_ADMIN");
      }

      await tx.organizationMembership.update({
        where: { id: membership.id },
        data: { active: false },
      });

      const remainingMemberships = await tx.organizationMembership.count({
        where: { userId: id, active: true, organization: { status: "ACTIVE" } },
      });
      if (remainingMemberships === 0) {
        await tx.user.update({
          where: { id },
          data: { active: false, sessionVersion: { increment: 1 } },
        });
      }

      await tx.auditLog.create({
        data: {
          action: "USER_REMOVED_FROM_ORGANIZATION",
          entity: "User",
          entityId: id,
          userId: tenant.userId,
          metadata: { organizationId: tenant.organizationId, name: membership.user.name, role: membership.role },
        },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "USER_NOT_FOUND") return NextResponse.json({ error: "Usuário não encontrado nesta organização." }, { status: 404 });
    if (error instanceof Error && error.message === "LAST_ADMIN") return NextResponse.json({ error: "A organização precisa manter pelo menos um administrador ativo." }, { status: 409 });
    return apiError(error, "Não foi possível remover o usuário.");
  }
}
