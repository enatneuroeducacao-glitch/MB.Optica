import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {startOfBusinessDay,startOfBusinessMonth,businessMonthKey} from "@/lib/business-time";
import {isInConfirmedSalesPeriod} from "@/lib/confirmed-sales-period";

const n=(v:any)=>Number(v||0);

export async function GET(){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "relatorios");
    const today=startOfBusinessDay();
    const since=new Date(today.getTime()-365*24*60*60*1000);
    const thirtyDaysAgo=new Date(today.getTime()-30*24*60*60*1000);
    const storeSettings=await db.storeSettings.findFirst({where:{active:true},select:{shiftStartTime:true,shiftEndTime:true,timeTrackingEnabled:true,timezone:true}});
    const [customers,products,orders,sales,accounts,settlements,cashSessions,stockMovements,quotes,prescriptions,appointments,auditLogs,fiscalDocuments,users,suppliers]=await Promise.all([
      db.customer.findMany({select:{id:true,name:true,cpfCnpj:true,phone:true,active:true,createdAt:true}}),
      db.product.findMany({include:{category:{select:{name:true}},supplier:{select:{name:true}},lots:{where:{archived:false},select:{quantity:true}}}}),
      db.opticalOrder.findMany({include:{customer:{select:{name:true}},seller:{select:{name:true}},items:true,events:true},orderBy:{createdAt:"desc"},take:1000}),
      db.sale.findMany({include:{accounts:true,fiscalDocument:true},orderBy:{createdAt:"desc"},take:1000}),
      db.account.findMany({include:{customer:{select:{name:true}},supplier:{select:{name:true}},sale:{select:{number:true}}}}),
      db.accountSettlement.findMany({orderBy:{paidAt:"desc"},take:2000}),
      db.cashSession.findMany({orderBy:{openedAt:"desc"},take:365}),
      db.stockMovement.findMany({include:{product:{select:{code:true,description:true,cost:true,salePrice:true}}},orderBy:{createdAt:"desc"},take:2000}),
      db.quote.findMany({include:{customer:{select:{name:true}},seller:{select:{name:true}},items:true,order:true},orderBy:{createdAt:"desc"},take:1000}),
      db.prescription.findMany({include:{customer:{select:{name:true}}},orderBy:{date:"desc"},take:1000}),
      db.appointment.findMany({include:{customer:{select:{name:true}}},orderBy:{scheduledAt:"asc"},take:1000}),
      db.auditLog.findMany({include:{user:{select:{name:true,role:true}}},orderBy:{createdAt:"desc"},take:2000}),
      db.fiscalDocument.findMany({include:{sale:{select:{number:true,total:true}}},orderBy:{createdAt:"desc"},take:1000}),
      db.user.findMany({select:{id:true,name:true,email:true,role:true,active:true,lastLoginAt:true}}),
      db.supplier.findMany({include:{products:{select:{id:true}}},orderBy:{name:"asc"}})
    ]);

    // Hydrate legacy sales and their items by scalar IDs. Nullable organizationId
    // values make composite Prisma relations unreliable for old single-store rows.
    const reportCustomerIds=Array.from(new Set<string>(sales.map((sale:any)=>sale.customerId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const reportSellerIds=Array.from(new Set<string>(sales.map((sale:any)=>sale.sellerId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const reportSaleIds=sales.map((sale:any)=>sale.id);
    const [reportCustomers,reportSellers,reportSaleItems,reportPayments]=await Promise.all([
      reportCustomerIds.length?db.customer.findMany({where:{id:{in:reportCustomerIds}},select:{id:true,name:true}}):Promise.resolve([]),
      reportSellerIds.length?db.user.findMany({where:{id:{in:reportSellerIds}},select:{id:true,name:true}}):Promise.resolve([]),
      reportSaleIds.length?db.saleItem.findMany({where:{saleId:{in:reportSaleIds}}}):Promise.resolve([]),
      reportSaleIds.length?db.payment.findMany({where:{saleId:{in:reportSaleIds}},orderBy:{paidAt:"asc"}}):Promise.resolve([])
    ]);
    const reportProductIds=Array.from(new Set<string>(reportSaleItems.map((item:any)=>item.productId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const reportProducts=reportProductIds.length?await db.product.findMany({where:{id:{in:reportProductIds}},select:{id:true,code:true,description:true}}):[];
    const reportMethodIds=Array.from(new Set<string>(reportPayments.map((payment:any)=>payment.methodId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const reportMethods=reportMethodIds.length?await db.paymentMethod.findMany({where:{id:{in:reportMethodIds}},select:{id:true,name:true}}):[];
    const reportMethodById=new Map(reportMethods.map((method:any)=>[method.id,method]));
    const reportPaymentsBySale=new Map<string,any[]>();
    for(const payment of reportPayments){
      const list=reportPaymentsBySale.get(payment.saleId)||[];
      list.push({...payment,method:{name:reportMethodById.get(payment.methodId)||"Não informado"}});
      reportPaymentsBySale.set(payment.saleId,list);
    }
    const cashSessionPairs=cashSessions.map((session:any)=>({sessionId:session.id,organizationId:session.organizationId}));
    const reportCashMovements=cashSessionPairs.length?await db.cashMovement.findMany({where:{OR:cashSessionPairs},orderBy:{createdAt:"asc"}}):[];
    const cashSessionsWithMovements=cashSessions.map((session:any)=>({
      ...session,
      movements:reportCashMovements.filter((movement:any)=>movement.sessionId===session.id&&movement.organizationId===session.organizationId)
    }));
    const reportCustomerById=new Map(reportCustomers.map((customer:any)=>[customer.id,customer]));
    const reportSellerById=new Map(reportSellers.map((seller:any)=>[seller.id,seller]));
    const reportProductById=new Map(reportProducts.map((product:any)=>[product.id,product]));
    const reportItemsBySale=new Map<string,any[]>();
    for(const item of reportSaleItems){
      const list=reportItemsBySale.get(item.saleId)||[];
      list.push({...item,product:item.productId?reportProductById.get(item.productId)||null:null});
      reportItemsBySale.set(item.saleId,list);
    }
    const salesWithDetails=sales.map((sale:any)=>({
      ...sale,
      customer:sale.customerId?reportCustomerById.get(sale.customerId)||null:null,
      seller:reportSellerById.get(sale.sellerId)||null,
      items:reportItemsBySale.get(sale.id)||[],
      payments:reportPaymentsBySale.get(sale.id)||[]
    }));

    // Resolve settlements by the required accountId instead of relying on a nullable
    // composite Prisma relation (legacy rows may have organizationId = NULL).
    const accountById = new Map(accounts.map((account:any)=>[account.id,account]));
    const settlementsWithAccount = settlements.map((settlement:any)=>({
      ...settlement,
      account:accountById.has(settlement.accountId)?{type:accountById.get(settlement.accountId).type,description:accountById.get(settlement.accountId).description}:null
    }));

    // Usa o mesmo corte operacional em todos os módulos para não misturar
    // vendas históricas anteriores a 17/10/2026 com a integração atual.
    const activeSales=salesWithDetails.filter((s:any)=>!s.canceled&&isInConfirmedSalesPeriod(s.createdAt));
    const octoberSales=activeSales.filter((sale:any)=>businessMonthKey(sale.createdAt)==="2026-10");
    const octoberPayments=octoberSales.flatMap((sale:any)=>sale.payments||[]).filter((payment:any)=>!payment.reversedAt);
    const octoberReconciliation={
      sales:octoberSales.length,
      salesRevenue:Math.round(octoberSales.reduce((sum:number,sale:any)=>sum+n(sale.total),0)*100)/100,
      receivedInOctober:Math.round(octoberPayments.filter((payment:any)=>businessMonthKey(payment.paidAt)==="2026-10").reduce((sum:number,payment:any)=>sum+n(payment.amount),0)*100)/100,
      receivedInNovember:Math.round(octoberPayments.filter((payment:any)=>businessMonthKey(payment.paidAt)==="2026-11").reduce((sum:number,payment:any)=>sum+n(payment.amount),0)*100)/100
    };
    const saleTotal=activeSales.reduce((a:number,s:any)=>a+n(s.total),0);
    const saleCost=activeSales.reduce((a:number,s:any)=>a+s.items.reduce((x:number,i:any)=>x+n(i.unitCost)*n(i.quantity),0),0);
    const paid=settlementsWithAccount.filter((x:any)=>x.account?.type==="RECEBER").reduce((a:number,x:any)=>a+n(x.amount),0);
    const payablePaid=settlementsWithAccount.filter((x:any)=>x.account?.type==="PAGAR").reduce((a:number,x:any)=>a+n(x.amount),0);
    const receivable=accounts.filter((a:any)=>a.type==="RECEBER"&&a.status!=="PAGO"&&a.status!=="CANCELADO").reduce((a:number,x:any)=>a+Math.max(0,n(x.amount)-n(x.paidAmount)),0);
    const payable=accounts.filter((a:any)=>a.type==="PAGAR"&&a.status!=="PAGO"&&a.status!=="CANCELADO").reduce((a:number,x:any)=>a+Math.max(0,n(x.amount)-n(x.paidAmount)),0);
    const cashSessionsOpen=cashSessionsWithMovements.filter((c:any)=>!c.closedAt);
    const cashBalance=cashSessionsOpen.reduce((total:number,c:any)=>total+n(c.openingCash)+c.movements.filter((m:any)=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((a:number,m:any)=>a+n(m.amount),0)-c.movements.filter((m:any)=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((a:number,m:any)=>a+n(m.amount),0),0);

    const stock=products.map((p:any)=>{
      // Mantém o relatório alinhado à tela de estoque: lotes não arquivados são a fonte do saldo atual.
      const quantity=p.lots.reduce((a:number,l:any)=>a+n(l.quantity),0);
      return {id:p.id,code:p.code,description:p.description,category:p.category?.name||"",brand:p.brand||"",quantity,minimum:n(p.minimumStock),cost:n(p.cost),salePrice:n(p.salePrice),stockControlled:p.stockControlled};
    });
    const controlledStock=stock.filter((p:any)=>p.stockControlled);
    const lowStock=controlledStock.filter((p:any)=>p.quantity<=p.minimum);
    const zeroStock=controlledStock.filter((p:any)=>p.quantity<=0);

    const orderStatuses=["ORCAMENTO","APROVADO","PEDIDO","AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","RETORNO_GARANTIA","PRONTO","ENTREGUE","CANCELADO","DEVOLVIDO"];
    const orderStatus:Record<string,number>={};
    orderStatuses.forEach((status)=>{orderStatus[status]=orders.filter((o:any)=>o.status===status).length});

    const paymentMap:Record<string,number>={};
    activeSales.flatMap((s:any)=>s.payments).forEach((p:any)=>{const key=p.method?.name||"Não informado";paymentMap[key]=(paymentMap[key]||0)+n(p.amount)});
    const sellerMap:Record<string,number>={};
    activeSales.forEach((s:any)=>{const key=s.seller?.name||"Sem vendedor";sellerMap[key]=(sellerMap[key]||0)+n(s.total)});
    const itemMap:Record<string,number>={};
    activeSales.flatMap((s:any)=>s.items).forEach((i:any)=>{const key=i.description||"Item";itemMap[key]=(itemMap[key]||0)+n(i.total)});

    const monthly:any[]=[];
    for(let idx=11;idx>=0;idx--){
      const d=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()-idx,1,3));
      const monthKey=businessMonthKey(d);
      const rows=activeSales.filter((s:any)=>businessMonthKey(s.createdAt)===monthKey);
      monthly.push({month:monthKey,sales:rows.length,total:rows.reduce((a:number,x:any)=>a+n(x.total),0),received:rows.flatMap((x:any)=>x.payments).reduce((a:number,p:any)=>a+n(p.amount),0)});
    }

    const inconsistencies:Array<{severity:string;type:string;message:string;entity?:string;entityId?:string}>=[];
    const push=(severity:string,type:string,message:string,entity?:string,entityId?:string)=>{inconsistencies.push({severity,type,message,entity,entityId})};

    cashSessionsWithMovements.forEach((session:any)=>{
      const entries=session.movements.filter((m:any)=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((sum:number,m:any)=>sum+n(m.amount),0);
      const exits=session.movements.filter((m:any)=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((sum:number,m:any)=>sum+n(m.amount),0);
      const expected=n(session.openingCash)+entries-exits;
      if(session.closedAt&&session.closingCash!==null&&Math.abs(n(session.closingCash)-expected)>0.01){
        const difference=n(session.closingCash)-expected;
        push("ATENÇÃO","CAIXA","Fechamento da sessão de caixa diverge do saldo calculado em "+("R$ "+Math.abs(difference).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}))+". Revise as movimentações e a justificativa do fechamento.","CashSession",session.id);
      }
      session.movements.forEach((movement:any)=>{
        if(movement.referenceId&&/^Pagamento da venda\b/i.test(String(movement.description||""))&&!salesWithDetails.some((sale:any)=>sale.id===movement.referenceId)){
          push("CRÍTICO","CAIXA","Movimentação de caixa aponta para uma venda de origem inexistente: "+movement.description,"CashMovement",movement.id);
        }
      });
    });

    products.forEach((p:any)=>{
      const q=stock.find((x:any)=>x.id===p.id)?.quantity||0;
      if(p.stockControlled&&q<0)push("CRÍTICO","ESTOQUE","Estoque negativo: "+p.description+" ("+q+")","Product",p.id);
      if(n(p.salePrice)>0&&n(p.salePrice)<n(p.cost))push("ALERTA","MARGEM","Preço de venda abaixo do custo: "+p.description,"Product",p.id);
    });
    accounts.forEach((a:any)=>{
      if(n(a.paidAmount)>n(a.amount)+0.01)push("CRÍTICO","FINANCEIRO","Conta com pagamento superior ao valor: "+a.description,"Account",a.id);
      if(a.dueDate<today&&a.status!=="PAGO"&&a.status!=="CANCELADO"&&!a.writtenOffAt)push("ATENÇÃO","VENCIMENTO","Título vencido: "+a.description,"Account",a.id);
    });
    salesWithDetails.forEach((s:any)=>{
      const itemTotal=s.items.reduce((a:number,i:any)=>a+n(i.total),0);
      if(!s.canceled&&Math.abs(itemTotal+n(s.surcharge)-n(s.discount)-n(s.total))>0.05)push("CRÍTICO","VENDA","Total da venda #"+s.number+" não confere com os itens","Sale",s.id);
      if(!s.canceled)(s.items||[]).forEach((item:any)=>{
        if(n(item.total)>0&&n(item.unitCost)<=0){
          const description=item.product?.description||item.description||"item sem descrição";
          push("ATENÇÃO","MARGEM","Custo unitário não informado para "+description+" na venda #"+s.number+". A margem bruta desta venda pode estar superestimada.","SaleItem",item.id);
        }
      });
      if(!s.canceled&&!s.sellerId)push("CRÍTICO","VENDA","Venda #"+s.number+" sem vendedor","Sale",s.id);
    });
    orders.forEach((o:any)=>{
      if(o.status==="PRONTO"&&!o.dueDate)push("ALERTA","PEDIDO","Pedido #"+o.number+" pronto para entrega sem data prevista definida","OpticalOrder",o.id);
      if(o.status==="ENTREGUE"&&!o.deliveredAt)push("ATENÇÃO","PEDIDO","Pedido #"+o.number+" entregue sem data efetiva de entrega registrada. Regularize o histórico se necessário.","OpticalOrder",o.id);
      if(o.status==="EM_PRODUCAO"&&!o.laboratory)push("CRÍTICO","LABORATÓRIO","Pedido #"+o.number+" em produção sem laboratório","OpticalOrder",o.id);
    });
    fiscalDocuments.forEach((f:any)=>{
      if(f.status==="REJEITADO")push("CRÍTICO","FISCAL","Documento fiscal rejeitado: "+(f.rejectionMessage||f.number||f.id),"FiscalDocument",f.id);
      if(f.status==="AUTORIZADO"&&!f.accessKey)push("CRÍTICO","FISCAL","Documento fiscal autorizado sem chave de acesso","FiscalDocument",f.id);
    });
    customers.forEach((c:any)=>{if(c.active&&(!c.name||c.name.trim().length<3))push("ALERTA","CADASTRO","Cliente ativo com nome incompleto","Customer",c.id)});
    quotes.forEach((q:any)=>{if(q.status==="ABERTO"&&q.validUntil&&q.validUntil<today)push("ATENÇÃO","ORÇAMENTO","Orçamento #"+q.number+" vencido e ainda aberto","Quote",q.id)});

    const recentAudit=auditLogs.filter((a:any)=>a.createdAt>=since);
    const topItems=Object.entries(itemMap).sort((a:any,b:any)=>n(b[1])-n(a[1])).slice(0,20).map(([description,total])=>({description,total}));

    return NextResponse.json({
      generatedAt:new Date().toISOString(),
      summary:{customers:customers.length,activeCustomers:customers.filter((c:any)=>c.active).length,products:products.length,lowStock:lowStock.length,zeroStock:zeroStock.length,sales:activeSales.length,saleTotal,saleCost,grossMargin:saleTotal-saleCost,orders:orders.length,quotes:quotes.length,receivable,payable,received:paid,payablePaid,cashBalance,openCash:cashSessionsOpen.length,fiscalPending:fiscalDocuments.filter((f:any)=>f.status==="PENDENTE").length,fiscalRejected:fiscalDocuments.filter((f:any)=>f.status==="REJEITADO").length,auditEvents:recentAudit.length,inconsistencies:inconsistencies.length},
      sales:{monthly,paymentMethods:Object.entries(paymentMap).map(([name,value])=>({name,value})),bySeller:Object.entries(sellerMap).map(([name,total])=>({name,total})),topItems},
      octoberReconciliation,
      stock:{items:stock,lowStock,zeroStock,recentMovements:stockMovements.slice(0,100)},
      orders:{byStatus:orderStatus,recent:orders.slice(0,100).map((o:any)=>({number:o.number,status:o.status,customer:o.customer?.name||"Cliente não identificado",seller:o.seller?.name||"",laboratory:o.laboratory||"",dueDate:o.dueDate,createdAt:o.createdAt}))},
      finance:{accounts:accounts.slice(0,300),settlements:settlementsWithAccount.slice(0,300),cashSessions:cashSessionsWithMovements.slice(0,90),timeTracking:{enabled:storeSettings?.timeTrackingEnabled??true,shiftStartTime:storeSettings?.shiftStartTime||"09:00",shiftEndTime:storeSettings?.shiftEndTime||"18:00",timezone:storeSettings?.timezone||"America/Sao_Paulo"}},
      customers:{new30:customers.filter((c:any)=>c.createdAt>=thirtyDaysAgo).length,active:customers.filter((c:any)=>c.active).length,withPhone:customers.filter((c:any)=>c.phone).length,withoutDocument:customers.filter((c:any)=>!c.cpfCnpj).length},
      quotes:{open:quotes.filter((q:any)=>q.status==="ABERTO").length,expired:quotes.filter((q:any)=>q.status==="ABERTO"&&q.validUntil&&q.validUntil<today).length,converted:quotes.filter((q:any)=>q.order).length},
      prescriptions:{total:prescriptions.length,valid:prescriptions.filter((p:any)=>!p.validUntil||p.validUntil>=today).length,expired:prescriptions.filter((p:any)=>p.validUntil&&p.validUntil<today).length},
      appointments:{total:appointments.length,today:appointments.filter((a:any)=>startOfBusinessDay(a.scheduledAt).getTime()===today.getTime()).length,pending:appointments.filter((a:any)=>a.status==="AGENDADO").length},
      fiscal:{total:fiscalDocuments.length,authorized:fiscalDocuments.filter((f:any)=>f.status==="AUTORIZADO").length,rejected:fiscalDocuments.filter((f:any)=>f.status==="REJEITADO").length,pending:fiscalDocuments.filter((f:any)=>f.status==="PENDENTE").length},
      users:{total:users.length,active:users.filter((u:any)=>u.active).length},
      suppliers:{total:suppliers.length,withProducts:suppliers.filter((s:any)=>s.products.length>0).length},
      audit:{events:recentAudit.slice(0,300)},
      inconsistencies
    });
  }catch(error){
    return apiError(error,"Não foi possível gerar os relatórios.");
  }
}