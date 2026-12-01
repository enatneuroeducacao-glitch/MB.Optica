import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";
import {enqueueAccountingEvent} from "@/lib/accounting-events";

class PaymentIdempotencyConflictError extends Error {}

export async function POST(req:Request){
  let requestedIdempotencyKey="";
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "financeiro");
    const b=await req.json();
    const idempotencyKey=String(b.idempotencyKey||"").trim();
    requestedIdempotencyKey=idempotencyKey;
    if(!idempotencyKey||idempotencyKey.length>128) throw new Error("Chave de segurança da quitação ausente.");
    if(!b.accountId) throw new Error("accountId é obrigatório");
    const amount=Number(b.amount);
    if(!Number.isFinite(amount)||amount<=0) throw new Error("Valor inválido");

    const result=await db.$transaction(async(tx)=>{
      const previous=await tx.accountSettlement.findUnique({where:{idempotencyKey}});
      if(previous){
        if(previous.accountId!==String(b.accountId)||Math.abs(Number(previous.amount)-amount)>=0.001) throw new PaymentIdempotencyConflictError("Chave de idempotência já utilizada com dados diferentes.");
        const account=await tx.account.findUnique({where:{id:previous.accountId}});
        return {account,settlement:previous,movement:null,alreadyProcessed:true};
      }
      const account=await tx.account.findUnique({where:{id:b.accountId}});
      if(!account) throw new Error("Conta não encontrada");
      if(account.status==="PAGO"||account.status==="CANCELADO") throw new Error("Conta não pode receber nova quitação");

      const methodRecord=b.methodId
        ? await tx.paymentMethod.findUnique({where:{id:String(b.methodId)}})
        : b.method
          ? await tx.paymentMethod.findFirst({where:{name:String(b.method),active:true}})
          : null;
      if(!methodRecord||!methodRecord.active) throw new Error("Selecione um meio de pagamento cadastrado e ativo.");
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
          idempotencyKey,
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
              description:(account.type==="RECEBER"?"Recebimento: ":"Pagamento: ")+account.description,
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
            paymentMethod: methodRecord.name,
            paymentMethodName: methodRecord.name,
            paymentMethodId: methodRecord.id,
            reference: b.reference || null,
          },
        });
      } else {
        await enqueueAccountingEvent(tx, {
          eventType: "PAYMENT_RECEIVED",
          sourceType: "AccountSettlement",
          sourceId: settlement.id,
          idempotencyKey: "PAYMENT_RECEIVED:SETTLEMENT:" + settlement.id,
          payload: {
            amount,
            entryDate: settlement.paidAt.toISOString(),
            description: "Recebimento: " + account.description,
            paymentMethod: methodRecord.name,
            paymentMethodName: methodRecord.name,
            paymentMethodId: methodRecord.id,
            isCash: methodRecord.isCash,
            reference: b.reference || null,
            accountId: account.id,
            settlementId: settlement.id,
          },
        });
      }

      await writeAudit(tx,{action:"SETTLE",entity:"Account",entityId:account.id,metadata:{amount,method:b.method||methodRecord?.name||null,isCash:affectsCash}});
      return {account:updated,settlement,movement};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});

    return NextResponse.json(result,{status:201});
  }catch(error){
    if(error instanceof PaymentIdempotencyConflictError) return NextResponse.json({error:error.message},{status:409});
    if(error instanceof Prisma.PrismaClientKnownRequestError && error.code==="P2002" && requestedIdempotencyKey){
      try{
        const existing=await db.accountSettlement.findUnique({where:{idempotencyKey:requestedIdempotencyKey}});
        if(existing) return NextResponse.json({settlement:existing,alreadyProcessed:true});
      }catch(reconcileError){
        console.error(JSON.stringify({level:"error",event:"account_payment_idempotency_reconciliation_failed",errorName:reconcileError instanceof Error?reconcileError.name:typeof reconcileError}));
      }
    }
    return apiError(error,"Não foi possível registrar a quitação.");
  }
}