import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";

const allowed=new Set(["ENTRADA","SAIDA","SANGRIA","REFORCO"]);

export async function POST(req:Request){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "financeiro");
    const b=await req.json();
    if(!allowed.has(String(b.kind))) throw new Error("Tipo de movimentação inválido");
    const amount=Number(b.amount);
    if(!Number.isFinite(amount)||amount<=0) throw new Error("Valor inválido");

    const result=await db.$transaction(async(tx)=>{
      const session=await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
      if(!session) throw new Error("Não há caixa aberto");
      const movement=await tx.cashMovement.create({
        data:{
          organizationId:session.organizationId??null,
              sessionId:session.id,
          kind:String(b.kind),
          amount,
          description:String(b.description||"Movimentação de caixa"),
          referenceId:b.referenceId||undefined
        }
      });
      await writeAudit(tx,{action:"CREATE",entity:"CashMovement",entityId:movement.id,metadata:{kind:b.kind,amount}});
      return movement;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return NextResponse.json(result,{status:201});
  }catch(error){
    return apiError(error,"Não foi possível registrar a movimentação.");
  }
}
