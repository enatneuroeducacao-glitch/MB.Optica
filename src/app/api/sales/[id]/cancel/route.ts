import {enqueuePublishedProductStockSync} from "@/lib/site-stock-outbox";
import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";
import {requireRole} from "@/lib/auth";
import {enqueueAccountingEvent} from "@/lib/accounting-events";

export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const actor=await requireRole(["ADMIN","GERENTE","FINANCEIRO"]);
    const {id}=await params;
    const b=await req.json().catch(()=>({}));
    const reason=String(b.reason||"").trim();
    const reference=String(b.reference||"").trim();
    if(reason.length<3) throw new Error("Informe o motivo do cancelamento (mínimo 3 caracteres)");
    if(reason.length>500) throw new Error("O motivo deve ter no máximo 500 caracteres");
    if(reference.length>200) throw new Error("A referência do estorno deve ter no máximo 200 caracteres");

    const result=await db.$transaction(async(tx)=>{
      const sale=await tx.sale.findUnique({
        where:{id},
        include:{fiscalDocument:true}
      });
      if(!sale) throw new Error("Venda não encontrada");

      // Resolve financial children by their persisted scalar tenant keys.
      // Prisma relation includes can silently omit NULL/NULL composite joins
      // during the legacy tenant rollout, which would skip refunds on cancel.
      const persistedPayments=await tx.payment.findMany({
        where:{saleId:sale.id,organizationId:sale.organizationId}
      });
      const paymentMethodIds=[...new Set(persistedPayments.map(payment=>payment.methodId))];
      const paymentMethods=paymentMethodIds.length
        ? await tx.paymentMethod.findMany({where:{id:{in:paymentMethodIds}}})
        : [];
      const paymentMethodById=new Map(paymentMethods.map(method=>[method.id,method]));
      const salePayments=persistedPayments.map(payment=>({
        ...payment,
        method:paymentMethodById.get(payment.methodId)??null
      }));

      const saleAccounts=await tx.account.findMany({
        where:{saleId:sale.id,organizationId:sale.organizationId,type:"RECEBER"}
      });
      const accountIds=saleAccounts.map(account=>account.id);
      const settlements=accountIds.length
        ? await tx.accountSettlement.findMany({
            where:{accountId:{in:accountIds},organizationId:sale.organizationId}
          })
        : [];
      const settlementIds=settlements.map(settlement=>settlement.id);
      const settlementPayments=settlementIds.length
        ? await tx.payment.findMany({
            where:{accountSettlementId:{in:settlementIds},organizationId:sale.organizationId}
          })
        : [];
      const settlementPaymentById=new Map(settlementPayments.map(payment=>[payment.accountSettlementId,payment]));
      const settlementMethodIds=[...new Set(settlements.map(settlement=>settlement.methodId).filter((id):id is string=>Boolean(id)))];
      const settlementMethods=settlementMethodIds.length
        ? await tx.paymentMethod.findMany({where:{id:{in:settlementMethodIds}}})
        : [];
      const settlementMethodById=new Map(settlementMethods.map(method=>[method.id,method]));
      const settlementsByAccount=new Map<string,typeof settlements>();
      for(const settlement of settlements){
        const list=settlementsByAccount.get(settlement.accountId)||[];
        list.push(settlement);
        settlementsByAccount.set(settlement.accountId,list);
      }
      const accountsWithSettlements=saleAccounts.map(account=>({
        ...account,
        settlements:(settlementsByAccount.get(account.id)||[]).map(settlement=>({
          ...settlement,
          payment:settlementPaymentById.get(settlement.id)??null,
          paymentMethod:settlement.methodId?settlementMethodById.get(settlement.methodId)??null:null
        }))
      }));

      if(salePayments.some(payment => !payment.method)) throw new Error("Há pagamento sem meio de pagamento vinculado; corrija o cadastro antes de cancelar a venda.");
      if(sale.canceled) return sale;
      if(sale.fiscalDocument&&!["CANCELADO","REJEITADO","INUTILIZADO"].includes(sale.fiscalDocument.status)) throw new Error("Esta venda possui documento fiscal ativo. Resolva o cancelamento fiscal primeiro; depois cancele a venda para estornar o financeiro.");

      const activePayments=salePayments.filter(p=>!p.reversedAt);
      const unlinkedSettlements=accountsWithSettlements.flatMap(account=>account.settlements.filter(s=>!s.reversedAt&&(!s.payment||s.payment.reversedAt)));
      if(unlinkedSettlements.some(s=>!s.paymentMethod)) throw new Error("Há recebimentos conciliados sem meio de pagamento identificado. Regularize-os no financeiro antes de cancelar a venda.");
      if((activePayments.some(p=>p.method?.isCash!==true)||unlinkedSettlements.some(s=>s.paymentMethod?.isCash!==true))&&!reference) throw new Error("Informe a referência do estorno externo (NSU, protocolo ou comprovante) para os recebimentos que não são em dinheiro.");
      let cashRefunds=0;
      let pendingRefunds=0;

      for(const payment of activePayments){
        if(!payment.method) throw new Error("Pagamento sem meio de pagamento vinculado; corrija o cadastro antes de cancelar a venda.");
        if(payment.method.isCash){
          const session=await tx.cashSession.findFirst({
            where:{closedAt:null},
            orderBy:{openedAt:"desc"}
          });
          if(!session) throw new Error("É necessário um caixa aberto para devolver pagamento em dinheiro");

          await tx.cashMovement.create({
            data:{
              organizationId:session.organizationId??null,
              sessionId:session.id,
              kind:"SAIDA",
              amount:payment.amount,
              description:"Devolução do pagamento da venda #"+sale.number,
              referenceId:sale.id
            }
          });
          cashRefunds++;
        }else{
          await tx.account.create({data:{type:"PAGAR",description:"Reembolso pendente da venda #"+sale.number,customerId:sale.customerId||undefined,saleId:sale.id,dueDate:new Date(),amount:payment.amount,paidAmount:0,status:"PENDENTE",notes:reason+(reference?" | Referência do estorno: "+reference:"")}});
          pendingRefunds++;
        }

        const reversedAt=new Date();
        await tx.payment.update({
          where:{id:payment.id},
          data:{
            reversedAt,
            reversalReference:reference||reason
          }
        });
        await enqueueAccountingEvent(tx, {
          eventType: "PAYMENT_REVERSED",
          sourceType: "Payment",
          sourceId: payment.id,
          idempotencyKey: "PAYMENT_REVERSED:" + payment.id,
          payload: { amount: Number(payment.amount), entryDate: reversedAt.toISOString(), description: "Estorno do pagamento da venda #" + sale.number + " — " + reason },
        });
      }

      let reversedSettlements=0;
      let canceledAccounts=0;
      for(const account of accountsWithSettlements){
        const activeSettlements=account.settlements.filter(s=>!s.reversedAt);
        if(activeSettlements.length){
          await tx.accountSettlement.updateMany({
            where:{id:{in:activeSettlements.map(s=>s.id)}},
            data:{reversedAt:new Date()}
          });
          reversedSettlements+=activeSettlements.length;
          for(const settlement of activeSettlements){
            if(settlement.payment&&!settlement.payment.reversedAt) continue;
            const method=settlement.paymentMethod;
            if(!method) throw new Error("Meio de pagamento do recebimento não identificado; cancelamento bloqueado.");
            if(method.isCash){
              const session=await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
              if(!session) throw new Error("É necessário um caixa aberto para devolver recebimento em dinheiro.");
              await tx.cashMovement.create({data:{organizationId:session.organizationId??null,
              sessionId:session.id,kind:"SAIDA",amount:settlement.amount,description:"Devolução de recebimento da venda #"+sale.number,referenceId:sale.id}});
              cashRefunds++;
            }else{
              await tx.account.create({data:{type:"PAGAR",description:"Reembolso pendente da venda #"+sale.number,customerId:sale.customerId||undefined,saleId:sale.id,dueDate:new Date(),amount:settlement.amount,paidAmount:0,status:"PENDENTE",notes:reason+(reference?" | Referência do estorno: "+reference:"")}});
              pendingRefunds++;
            }
            await enqueueAccountingEvent(tx,{eventType:"PAYMENT_REVERSED",sourceType:"AccountSettlement",sourceId:settlement.id,idempotencyKey:"PAYMENT_REVERSED:SETTLEMENT:"+settlement.id,payload:{amount:Number(settlement.amount),entryDate:new Date().toISOString(),description:"Estorno do recebimento da venda #"+sale.number+" — "+reason}});
          }
        }

        await tx.account.update({
          where:{id:account.id},
          data:{paidAmount:0,status:"CANCELADO"}
        });
        canceledAccounts++;
      }

      const movements=await tx.stockMovement.findMany({
        where:{reference:"VENDA",referenceId:sale.id,type:"SAIDA"}
      });
      // Read the join table directly: Prisma composite relations do not resolve legacy rows
      // when organizationId is NULL during the additive tenant migration.
      const movementIds=movements.map(movement=>movement.id);
      const movementLotLinks=movementIds.length?await tx.stockMovementLot.findMany({where:{movementId:{in:movementIds}}}):[];
      const linksByMovement=new Map<string,typeof movementLotLinks>();
      for(const link of movementLotLinks){const list=linksByMovement.get(link.movementId)||[];list.push(link);linksByMovement.set(link.movementId,list);}
      for(const movement of movements){
        const lotLinks=linksByMovement.get(movement.id)||[];
        if(lotLinks.length===0) throw new Error("Venda possui saída de estoque sem rastreabilidade por lote; cancelamento bloqueado");
        for(const link of lotLinks){
          const updated=await tx.stockLot.updateMany({
            where:{id:link.lotId},
            data:{quantity:{increment:link.quantity}}
          });
          if(updated.count!==1) throw new Error("Lote de estoque não encontrado durante a devolução");
        }
        const returnMovement=await tx.stockMovement.create({
          data:{
            organizationId:movement.organizationId??null,
            productId:movement.productId,
            type:"DEVOLUCAO",
            quantity:movement.quantity,
            reference:"CANCELAMENTO_VENDA",
            referenceId:sale.id,
            notes:reason
          }
        });
        await tx.stockMovementLot.createMany({
          data:lotLinks.map(link=>({
            organizationId:returnMovement.organizationId??null,
            movementId:returnMovement.id,
            lotId:link.lotId,
            quantity:link.quantity
          }))
        });
      }

      const canceledAt=new Date();
      const canceled=await tx.sale.update({
        where:{id:sale.id},
        data:{canceled:true,canceledAt,cancelReason:reason}
      });
      await enqueueAccountingEvent(tx, {
        eventType: "SALE_REFUNDED",
        sourceType: "Sale",
        sourceId: sale.id,
        idempotencyKey: "SALE_REFUNDED:CANCEL:" + sale.id,
        payload: { amount: Number(sale.total), entryDate: canceledAt.toISOString(), description: "Estorno do reconhecimento da venda #" + sale.number + " — " + reason },
      });

      const affectedProductIds=[...new Set(movements.map(m=>m.productId))];
      for(const productId of affectedProductIds) await enqueuePublishedProductStockSync(tx,productId);

      await writeAudit(tx,{
        action:"CANCEL",
        entity:"Sale",
        entityId:sale.id,
        userId:actor.id,
        request:req,
        metadata:{
          reason,
          refundReference:reference||null,
          restoredMovements:movements.length,
          reversedPayments:activePayments.length,
          cashRefunds,
          pendingRefunds,
          reversedSettlements,
          canceledAccounts
        }
      });
      return canceled;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});

    return NextResponse.json({...result,siteSync:{queued:true}});
  }catch(error){
    return NextResponse.json({error:"Não foi possível cancelar a venda",detail:String(error)},{status:400});
  }
}