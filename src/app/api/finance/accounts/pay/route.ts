import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRole, requirePermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";
import {enqueueAccountingEvent} from "@/lib/accounting-events";

export async function POST(req:Request){
  try{
    await requireRole(["ADMIN","GERENTE","FINANCEIRO"]);
    await requirePermission("financeiro");
    const b=await req.json();
    if(!b.accountId) throw new Error("accountId é obrigatório");
    const amount=Number(b.amount);
    if(!Number.isFinite(amount)||amount<=0) throw new Error("Valor inválido");

    const result=await db.$transaction(async(tx)=>{
      const account=await tx.account.findUnique({where:{id:b.accountId}});
      if(!account) throw new Error("Conta não encontrada");
      if(account.status==="PAGO"||account.status==="CANCELADO") throw new Error("Conta não pode receber nova quitação");

      let methodRecord=null;
      if(b.methodId){
        methodRecord=await tx.paymentMethod.findUnique({where:{id:String(b.methodId)}});
        if(!methodRecord||!methodRecord.active) throw new Error("Meio de pagamento inválido");
      }
      const paid=Number(account.paidAmount||0)+amount;
      const total=Number(account.amount);
      if(paid>total) throw new Error("Pagamento superior ao saldo da conta");

      const status=paid===total?"PAGO":"PARCIAL";

      const updated=await tx.account.update({
        where:{id:account.id},
        data:{paidAmount:paid,status}
      });

      const settlement=await tx.accountSettlement.create({
        data:{
          accountId:account.id,
          amount,
          method:b.method||methodRecord?.name||undefined,
          methodId:methodRecord?.id,
          reference:b.reference||undefined,
          notes:b.notes||undefined
        }
      });

      const affectsCash=methodRecord?methodRecord.isCash:true;
      const session=affectsCash
        ? await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}})
        : null;
      if(affectsCash&&!session) throw new Error("Não há caixa aberto para registrar a quitação");

      const movement=affectsCash&&session
        ? await tx.cashMovement.create({
            data:{
              sessionId:session.id,
              kind:account.type==="RECEBER"?"ENTRADA":"SAIDA",
              amount,
              description:"Pagamento: "+account.description,
              referenceId:account.id
            }
          })
        : null;

      if (account.type === "PAGAR") {
        await enqueueAccountingEvent(tx, {
          eventType: "SUPPLIER_PAYMENT_MADE",
          sourceType: "AccountSettlement",
          sourceId: settlement.id,
          idempotencyKey: "SUPPLIER_PAYMENT_MADE:" + settlement.id,
          payload: {
            amount,
            entryDate: settlement.paidAt.toISOString(),
            description: "Quitação de fornecedor: " + account.description,
            accountId: account.id,
            supplierId: account.supplierId,
            paymentMethod: b.method || methodRecord?.name || null,
            paymentMethodId: methodRecord?.id || null,
            reference: b.reference || null,
          },
        });
      }

      await writeAudit(tx,{action:"SETTLE",entity:"Account",entityId:account.id,metadata:{amount,method:b.method||methodRecord?.name||null,isCash:affectsCash}});
      return {account:updated,settlement,movement};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});

    return NextResponse.json(result,{status:201});
  }catch(error){
    return apiError(error,"Não foi possível registrar a quitação.");
  }
}