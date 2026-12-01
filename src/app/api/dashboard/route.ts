import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";

const startOfDay=(d:Date)=>{const x=new Date(d);x.setHours(0,0,0,0);return x};
const num=(v:any)=>Number(v||0);
const outstanding=(rows:{amount:any;paidAmount:any}[])=>rows.reduce((s,r)=>s+Math.max(0,num(r.amount)-num(r.paidAmount)),0);

export async function GET(){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","VENDEDOR","FINANCEIRO","LABORATORIO"], "dashboard");
    const today=startOfDay(new Date());
    const tomorrow=new Date(today); tomorrow.setDate(tomorrow.getDate()+1);
    const [customers,products,orders,receivableRows,payableRows,sales,appointments,cashSessions,integratedProducts]=await Promise.all([
      db.customer.count({where:{active:true}}),
      db.product.findMany({where:{active:true},select:{id:true,minimumStock:true,stockControlled:true,lots:{where:{archived:false},select:{quantity:true}}}}),
      db.opticalOrder.findMany({where:{status:{notIn:["ENTREGUE","CANCELADO","DEVOLVIDO"]}},include:{customer:{select:{name:true}}},orderBy:{createdAt:"desc"},take:8}),
      db.account.findMany({where:{type:"RECEBER",status:{in:["PENDENTE","PARCIAL"]},writtenOffAt:null},select:{amount:true,paidAmount:true}}),
      db.account.findMany({where:{type:"PAGAR",status:{in:["PENDENTE","PARCIAL"]}},select:{amount:true,paidAmount:true}}),
      db.sale.findMany({where:{canceled:false,createdAt:{gte:today,lt:tomorrow}},select:{total:true,payments:{select:{amount:true,reversedAt:true}}}}),
      db.appointment.findMany({where:{scheduledAt:{gte:today,lt:tomorrow},status:{notIn:["CANCELADO","CONCLUIDO"]}},include:{customer:{select:{name:true}}},orderBy:{scheduledAt:"asc"},take:8}),
      db.cashSession.findMany({where:{closedAt:null},include:{movements:true},orderBy:{openedAt:"desc"},take:5}),
      db.legacyRecord.count({where:{source:"BEEPSTART",targetEntity:"Product",status:"IMPORTED_SELECTIVELY"}})
    ]);
    // O saldo atual é definido pelos lotes não arquivados; movimentos são trilha histórica e podem conter registros legados sem vínculo.
    const stock=products.map((p:any)=>({quantity:p.lots.reduce((s:number,l:any)=>s+num(l.quantity),0),minimumStock:num(p.minimumStock),stockControlled:p.stockControlled}));
    const controlledStock=stock.filter((p:any)=>p.stockControlled);
    const lowStock=controlledStock.filter((p:any)=>p.quantity<=p.minimumStock).length;
    const zeroStock=controlledStock.filter((p:any)=>p.quantity<=0).length;
    const salesToday=sales.reduce((s:number,x:any)=>s+num(x.total),0);
    const receivedToday=sales.flatMap((x:any)=>x.payments||[]).filter((p:any)=>!p.reversedAt).reduce((s:number,p:any)=>s+num(p.amount),0);
    const cashBalance=cashSessions.reduce((total:number,c:any)=>total+num(c.openingCash)+c.movements.filter((m:any)=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((s:number,m:any)=>s+num(m.amount),0)-c.movements.filter((m:any)=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((s:number,m:any)=>s+num(m.amount),0),0);
    const overdue=await db.account.count({where:{status:{in:["PENDENTE","PARCIAL"]},dueDate:{lt:today}}});
    const labRows=await db.opticalOrder.groupBy({by:["status"],where:{status:{in:["AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","RETORNO_GARANTIA","PRONTO"]}},_count:{_all:true}});
    const laboratory:Record<string,number>={}; labRows.forEach((r:any)=>{laboratory[r.status]=r._count._all});
    return NextResponse.json({customers,products:products.length,integratedProducts,orders:orders.length,receivables:outstanding(receivableRows),payables:outstanding(payableRows),salesToday,receivedToday,cashBalance,cashOpen:cashSessions.length>0,lowStock,zeroStock,overdue,appointmentsToday:appointments.length,appointments,recentOrders:orders,laboratory});
  }catch(error){return apiError(error,"Não foi possível carregar o dashboard.");}
}