import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {startOfBusinessDay} from "@/lib/business-time";

const num=(v:any)=>Number(v||0);
const outstanding=(rows:{amount:any;paidAmount:any}[])=>rows.reduce((s,r)=>s+Math.max(0,num(r.amount)-num(r.paidAmount)),0);

export async function GET(){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","VENDEDOR","FINANCEIRO","LABORATORIO"], "dashboard");
    const today=startOfBusinessDay();
    const tomorrow=new Date(today.getTime()+24*60*60*1000);
    const [customers,products,orders,receivableRows,payableRows,sales,appointments,cashSessions,integratedProducts]=await Promise.all([
      db.customer.count({where:{active:true}}),
      db.product.findMany({where:{active:true},select:{id:true,minimumStock:true,stockControlled:true,lots:{where:{archived:false},select:{quantity:true}}}}),
      db.opticalOrder.findMany({where:{status:{notIn:["ENTREGUE","CANCELADO","DEVOLVIDO"]}},orderBy:{createdAt:"desc"},take:8}),
      db.account.findMany({where:{type:"RECEBER",status:{in:["PENDENTE","PARCIAL"]},writtenOffAt:null},select:{amount:true,paidAmount:true}}),
      db.account.findMany({where:{type:"PAGAR",status:{in:["PENDENTE","PARCIAL"]}},select:{amount:true,paidAmount:true}}),
      db.sale.findMany({where:{canceled:false,createdAt:{gte:today,lt:tomorrow}},select:{id:true,total:true}}),
      db.appointment.findMany({where:{scheduledAt:{gte:today,lt:tomorrow},status:{notIn:["CANCELADO","CONCLUIDO"]}},orderBy:{scheduledAt:"asc"},take:8}),
      db.cashSession.findMany({where:{closedAt:null},orderBy:{openedAt:"desc"},take:5}),
      db.legacyRecord.count({where:{source:"BEEPSTART",targetEntity:"Product",status:"IMPORTED_SELECTIVELY"}})
    ]);
    // Resolver vínculos legados por chaves escalares: relações compostas com organizationId NULL
    // podem ocultar clientes, pagamentos e movimentações válidas em includes do Prisma.
    const relatedCustomerIds=[...new Set([
      ...orders.map((order:any)=>order.customerId),
      ...appointments.map((appointment:any)=>appointment.customerId)
    ].filter(Boolean))];
    const saleIds=sales.map((sale:any)=>sale.id);
    const cashSessionPairs=cashSessions.map((session:any)=>({sessionId:session.id,organizationId:session.organizationId}));
    const [relatedCustomers,salePayments,cashMovements]=await Promise.all([
      relatedCustomerIds.length?db.customer.findMany({where:{id:{in:relatedCustomerIds}},select:{id:true,name:true}}):Promise.resolve([]),
      saleIds.length?db.payment.findMany({where:{saleId:{in:saleIds}},select:{saleId:true,amount:true,reversedAt:true}}):Promise.resolve([]),
      cashSessionPairs.length?db.cashMovement.findMany({where:{OR:cashSessionPairs},orderBy:{createdAt:"asc"}}):Promise.resolve([])
    ]);
    const customerById=new Map(relatedCustomers.map((customer:any)=>[customer.id,customer]));
    const ordersWithCustomer=orders.map((order:any)=>({...order,customer:customerById.get(order.customerId)||null}));
    const appointmentsWithCustomer=appointments.map((appointment:any)=>({...appointment,customer:customerById.get(appointment.customerId)||null}));
    const paymentsBySale=new Map<string,any[]>();
    for(const payment of salePayments){const list=paymentsBySale.get(payment.saleId)||[];list.push(payment);paymentsBySale.set(payment.saleId,list);}
    const cashSessionsWithMovements=cashSessions.map((session:any)=>({
      ...session,
      movements:cashMovements.filter((movement:any)=>movement.sessionId===session.id&&movement.organizationId===session.organizationId)
    }));
    // O saldo atual é definido pelos lotes não arquivados; movimentos são trilha histórica e podem conter registros legados sem vínculo.
    const stock=products.map((p:any)=>({quantity:p.lots.reduce((s:number,l:any)=>s+num(l.quantity),0),minimumStock:num(p.minimumStock),stockControlled:p.stockControlled}));
    const controlledStock=stock.filter((p:any)=>p.stockControlled);
    const lowStock=controlledStock.filter((p:any)=>p.quantity<=p.minimumStock).length;
    const zeroStock=controlledStock.filter((p:any)=>p.quantity<=0).length;
    const salesToday=sales.reduce((s:number,x:any)=>s+num(x.total),0);
    const receivedToday=salePayments.filter((payment:any)=>!payment.reversedAt).reduce((sum:number,payment:any)=>sum+num(payment.amount),0);
    const cashBalance=cashSessionsWithMovements.reduce((total:number,c:any)=>total+num(c.openingCash)+c.movements.filter((m:any)=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((s:number,m:any)=>s+num(m.amount),0)-c.movements.filter((m:any)=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((s:number,m:any)=>s+num(m.amount),0),0);
    const overdue=await db.account.count({where:{status:{in:["PENDENTE","PARCIAL"]},dueDate:{lt:today}}});
    const labRows=await db.opticalOrder.groupBy({by:["status"],where:{status:{in:["AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","RETORNO_GARANTIA","PRONTO"]}},_count:{_all:true}});
    const laboratory:Record<string,number>={}; labRows.forEach((r:any)=>{laboratory[r.status]=r._count._all});
    return NextResponse.json({customers,products:products.length,integratedProducts,orders:ordersWithCustomer.length,receivables:outstanding(receivableRows),payables:outstanding(payableRows),salesToday,receivedToday,cashBalance,cashOpen:cashSessionsWithMovements.length>0,lowStock,zeroStock,overdue,appointmentsToday:appointmentsWithCustomer.length,appointments:appointmentsWithCustomer,recentOrders:ordersWithCustomer,laboratory});
  }catch(error){return apiError(error,"Não foi possível carregar o dashboard.");}
}