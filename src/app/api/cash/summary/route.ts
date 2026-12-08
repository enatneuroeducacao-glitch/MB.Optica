import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";

export async function GET(){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "financeiro");
    const session=await db.cashSession.findFirst({
      where:{closedAt:null},
      orderBy:{openedAt:"desc"},
      select:{id:true,openedAt:true,openingCash:true,organizationId:true}
    });
    if(!session) return NextResponse.json({error:"Não há caixa aberto"},{status:404});

    // Resolve cash movements by scalar foreign keys. The nullable composite
    // tenant relation can omit valid NULL/NULL legacy movements in Prisma
    // relation includes, which would make the online cash balance inaccurate.
    const movements=await db.cashMovement.findMany({
      where:{sessionId:session.id,organizationId:session.organizationId},
      orderBy:{createdAt:"asc"}
    });

    // Keep the session tenant boundary explicit. A null organizationId is the
    // legacy owner scope and must match only legacy records, not every tenant.
    const payments=await db.payment.findMany({
      where:{
        paidAt:{gte:session.openedAt},
        reversedAt:null,
        organizationId:session.organizationId
      },
      orderBy:{paidAt:"asc"},
      select:{
        id:true,
        saleId:true,
        methodId:true,
        amount:true,
        reference:true,
        paidAt:true
      }
    });

    // Prisma's composite relations can omit legacy NULL/NULL links. Resolve
    // these records by their persisted scalar IDs so the cash report does not
    // display valid receipts as "Cliente/Meio não identificado".
    const saleIds=[...new Set(payments.map(p=>p.saleId))];
    const methodIds=[...new Set(payments.map(p=>p.methodId))];
    const sales=saleIds.length?await db.sale.findMany({
      where:{id:{in:saleIds},organizationId:session.organizationId},
      select:{id:true,number:true,customerId:true}
    }):[];
    const customerIds=[...new Set(sales.map(s=>s.customerId).filter((id):id is string=>Boolean(id)))];
    const customers=customerIds.length?await db.customer.findMany({
      where:{id:{in:customerIds},organizationId:session.organizationId},
      select:{id:true,name:true}
    }):[];
    const methods=methodIds.length?await db.paymentMethod.findMany({
      where:{id:{in:methodIds},organizationId:session.organizationId},
      select:{id:true,name:true,isCash:true}
    }):[];

    const saleById=new Map(sales.map(s=>[s.id,s]));
    const customerById=new Map(customers.map(c=>[c.id,c]));
    const methodById=new Map(methods.map(m=>[m.id,m]));
    const entries=movements.filter(m=>m.kind==="ENTRADA"||m.kind==="REFORCO").reduce((sum,m)=>sum+Number(m.amount),0);
    const exits=movements.filter(m=>m.kind==="SAIDA"||m.kind==="SANGRIA").reduce((sum,m)=>sum+Number(m.amount),0);
    const cashPayments=payments.filter(p=>methodById.get(p.methodId)?.isCash === true).reduce((sum,p)=>sum+Number(p.amount),0);
    const nonCashPayments=payments.filter(p=>methodById.get(p.methodId)?.isCash !== true).reduce((sum,p)=>sum+Number(p.amount),0);
    // Pagamentos em dinheiro já geram CashMovement na venda; somá-los novamente duplicaria o saldo esperado.
    const expectedCash=Number(session.openingCash)+entries-exits;
    return NextResponse.json({
      session:{id:session.id,openedAt:session.openedAt,openingCash:Number(session.openingCash)},
      totals:{cashPayments,nonCashPayments,entries,exits,expectedCash},
      payments:payments.map(p=>{
        const sale=saleById.get(p.saleId);
        const customer=sale?.customerId?customerById.get(sale.customerId):null;
        const method=methodById.get(p.methodId);
        return {
          id:p.id,
          date:p.paidAt,
          saleNumber:sale?.number??null,
          customer:customer?.name||"Cliente não identificado",
          method:method?.name||"Meio não identificado",
          isCash:method?.isCash??false,
          amount:Number(p.amount),
          reference:p.reference||""
        };
      }),
      movements:movements.map(m=>({id:m.id,date:m.createdAt,kind:m.kind,description:m.description,amount:Number(m.amount)}))
    });
  }catch(error){
    return apiError(error,"Não foi possível montar a conferência do caixa.");
  }
}
