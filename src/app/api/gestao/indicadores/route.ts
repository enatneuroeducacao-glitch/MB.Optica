import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {startOfBusinessDay,startOfBusinessMonth,startOfPreviousBusinessMonth} from "@/lib/business-time";

const num=(value:any)=>Number(value||0);
const money=(value:number)=>Math.round(value*100)/100;

const outstanding=(rows:any[])=>rows.reduce(
  (sum,row)=>sum+Math.max(0,num(row.amount)-num(row.paidAmount)),
  0
);

const stockQuantity=(product:any)=>{
  // Os lotes ativos são a fonte única do saldo atual; movimentos permanecem como trilha histórica.
  return (product.lots||[]).reduce((sum:number,lot:any)=>sum+num(lot.quantity),0);
};

export async function GET(){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "relatorios");
    const now=new Date();
    const today=startOfBusinessDay(now);
    const tomorrow=new Date(today.getTime()+24*60*60*1000);
    const monthStart=startOfBusinessMonth(now);
    const nextMonthStart=new Date(Date.UTC(monthStart.getUTCFullYear(),monthStart.getUTCMonth()+1,1,3));
    const previousMonthStart=startOfPreviousBusinessMonth(now);
    const operationalStart=new Date(Date.UTC(2026,9,17,3));
    const effectiveMonthStart=monthStart<operationalStart&&nextMonthStart>operationalStart?operationalStart:monthStart;
    const effectivePreviousMonthStart=previousMonthStart<operationalStart&&monthStart>operationalStart?operationalStart:previousMonthStart;

    const [
      sales,
      previousMonthSales,
      products,
      receivables,
      payables,
      overdueAccounts,
      cashSessions,
      suppliers,
      supplierAccounts,
      unlinkedStockMovements
    ]=await Promise.all([
      db.sale.findMany({
        where:{canceled:false,createdAt:{gte:effectiveMonthStart,lt:tomorrow}},
        select:{
          id:true,
          total:true,
          discount:true,
          surcharge:true,
          createdAt:true,
          sellerId:true,
          items:{select:{quantity:true,unitCost:true,total:true,product:{select:{id:true,code:true,description:true}}}}
        }
      }),
      db.sale.findMany({
        where:{canceled:false,createdAt:{gte:effectivePreviousMonthStart,lt:monthStart}},
        select:{
          createdAt:true,
          total:true,
          discount:true,
          surcharge:true,
          items:{select:{quantity:true,unitCost:true,total:true,product:{select:{id:true,code:true,description:true}}}}
        }
      }),
      db.product.findMany({
        where:{active:true},
        select:{
          id:true,
          code:true,
          description:true,
          minimumStock:true,
          stockControlled:true,
          cost:true,
          salePrice:true,
          supplierId:true,
          lots:{where:{archived:false},select:{quantity:true}}
        }
      }),
      db.account.findMany({
        where:{type:"RECEBER",status:{in:["PENDENTE","PARCIAL"]},writtenOffAt:null},
        select:{id:true,description:true,customerId:true,supplierId:true,amount:true,paidAmount:true,dueDate:true,status:true,customer:{select:{name:true}}}
      }),
      db.account.findMany({
        where:{type:"PAGAR",status:{in:["PENDENTE","PARCIAL"]}},
        select:{id:true,description:true,customerId:true,supplierId:true,amount:true,paidAmount:true,dueDate:true,status:true}
      }),
      db.account.findMany({
        where:{
          status:{in:["PENDENTE","PARCIAL"]},
          writtenOffAt:null,
          dueDate:{lt:today}
        },
        select:{id:true,description:true,type:true,amount:true,paidAmount:true,dueDate:true,status:true,customerId:true,customer:{select:{name:true}}}
      }),
      db.cashSession.findMany({
        where:{closedAt:null},
        include:{movements:true},
        orderBy:{openedAt:"desc"},
        take:10
      }),
      db.supplier.findMany({
        where:{active:true},
        select:{id:true,name:true,products:{select:{id:true}}}
      }),
      db.account.findMany({
        where:{type:"PAGAR",status:{in:["PENDENTE","PARCIAL"]},supplierId:{not:null}},
        select:{supplierId:true,amount:true,paidAmount:true,dueDate:true,status:true}
      }),
      db.stockMovement.findMany({
        where:{lotLinks:{none:{}}},
        select:{type:true,quantity:true}
      })
    ]);

    const saleTotal=sales.reduce((sum,sale)=>sum+num(sale.total),0);
    const saleCost=sales.reduce(
      (sum,sale)=>sum+(sale.items||[]).reduce(
        (lineSum,item)=>lineSum+num(item.unitCost)*num(item.quantity),
        0
      ),
      0
    );
    const grossMargin=saleTotal-saleCost;
    const grossMarginPercent=saleTotal>0?(grossMargin/saleTotal)*100:0;
    const discountTotal=sales.reduce((sum,sale)=>sum+num(sale.discount),0);
    const grossSalesBeforeDiscount=sales.reduce((sum,sale)=>sum+(sale.items||[]).reduce((lineSum,item)=>lineSum+num(item.total),0)+num(sale.surcharge),0);
    const discountPercent=grossSalesBeforeDiscount>0?(discountTotal/grossSalesBeforeDiscount)*100:0;

    // O intervalo anterior já respeita o início operacional confirmado em 17/10/2026.
    const previousTotal=previousMonthSales.reduce((sum,sale)=>sum+num(sale.total),0);
    const previousCost=previousMonthSales.reduce(
      (sum,sale)=>sum+(sale.items||[]).reduce(
        (lineSum,item)=>lineSum+num(item.unitCost)*num(item.quantity),
        0
      ),
      0
    );
    const previousMargin=previousTotal-previousCost;
    const previousDiscountTotal=previousMonthSales.reduce((sum,sale)=>sum+num(sale.discount),0);
    const previousMarginPercent=previousTotal>0?(previousMargin/previousTotal)*100:0;
    const marginVariationPoints=grossMarginPercent-previousMarginPercent;
    const marginVariationPercent=previousMarginPercent!==0?(marginVariationPoints/Math.abs(previousMarginPercent))*100:null;

    const productMarginMap=new Map<string,{id:string,code:string,description:string,revenue:number,cost:number,quantity:number}>();
    sales.forEach(sale=>{
      (sale.items||[]).forEach(item=>{
        const product=item.product;
        if(!product?.id)return;
        const current=productMarginMap.get(product.id)||{id:product.id,code:product.code,description:product.description,revenue:0,cost:0,quantity:0};
        current.revenue+=num(item.total);
        current.cost+=num(item.unitCost)*num(item.quantity);
        current.quantity+=num(item.quantity);
        productMarginMap.set(product.id,current);
      });
    });
    const productMargins=Array.from(productMarginMap.values()).map(item=>({
      ...item,
      margin:money(item.revenue-item.cost),
      marginPercent:money(item.revenue>0?((item.revenue-item.cost)/item.revenue)*100:0)
    }));
    const insufficientMarginProducts=productMargins
      .filter(item=>item.revenue>0&&item.marginPercent<20)
      .sort((a,b)=>a.marginPercent-b.marginPercent)
      .slice(0,50);

    const soldQuantityMap=new Map<string,number>();
    sales.forEach(sale=>{
      (sale.items||[]).forEach(item=>{
        const productId=item.product?.id;
        if(!productId)return;
        soldQuantityMap.set(productId,(soldQuantityMap.get(productId)||0)+num(item.quantity));
      });
    });

    const stockMovementsWithoutLotLinks=unlinkedStockMovements.length;
    const quantityWithoutLotLinks=unlinkedStockMovements.reduce((sum:number,movement:any)=>{
      const quantity=num(movement.quantity);
      return sum+(movement.type==="SAIDA"?-quantity:quantity);
    },0);
    const stock=products.map(product=>{
      const quantity=stockQuantity(product);
      return {
        id:product.id,
        code:product.code,
        description:product.description,
        quantity,
        minimumStock:num(product.minimumStock),
        stockControlled:product.stockControlled!==false,
        cost:money(num(product.cost)),
        salePrice:money(num(product.salePrice)),
        stockCost:money(quantity*num(product.cost)),
        stockRetail:money(quantity*num(product.salePrice)),
        supplierId:product.supplierId,
        soldThisMonth:num(soldQuantityMap.get(product.id)),
        reorderQuantity:Math.max(0,num(product.minimumStock)-quantity),
        status:product.stockControlled===false?"NAO_CONTROLADO":quantity<0?"NEGATIVO":quantity===0?"ZERADO":quantity<=num(product.minimumStock)?"ABAIXO_MINIMO":"OK"
      };
    });

    const controlledStock=stock.filter(item=>item.stockControlled);
    const lowStock=controlledStock.filter(item=>item.quantity>0&&item.quantity<=item.minimumStock);
    const belowCostProducts=stock
      .filter(item=>item.salePrice>0&&item.salePrice<item.cost)
      .map(item=>({id:item.id,code:item.code,description:item.description,cost:item.cost,salePrice:item.salePrice,difference:money(item.salePrice-item.cost)}))
      .slice(0,50);
    const zeroStock=controlledStock.filter(item=>item.quantity<=0);
    const negativeStock=controlledStock.filter(item=>item.quantity<0);
    const criticalStock=controlledStock
      .filter(item=>item.status!=="OK")
      .sort((a,b)=>{
        const rank=(x:any)=>x.status==="NEGATIVO"?0:x.status==="ZERADO"?1:2;
        return rank(a)-rank(b)||b.reorderQuantity-a.reorderQuantity;
      });
    const replenishment=controlledStock
      .filter(item=>item.reorderQuantity>0)
      .sort((a,b)=>b.reorderQuantity-a.reorderQuantity)
      .slice(0,50);
    const stockCoverage=controlledStock.filter(item=>item.soldThisMonth>0).map(item=>({
      id:item.id,code:item.code,description:item.description,quantity:item.quantity,soldThisMonth:item.soldThisMonth,
      estimatedDaysCoverage:Math.round((item.quantity/item.soldThisMonth)*new Date().getDate()),
      status:item.status
    })).sort((a,b)=>a.estimatedDaysCoverage-b.estimatedDaysCoverage).slice(0,50);

    const openReceivable=receivables.map(account=>({
      id:account.id,description:account.description,customerId:account.customerId,customerName:account.customer?.name||null,supplierId:account.supplierId,
      amount:money(Math.max(0,num(account.amount)-num(account.paidAmount))),dueDate:account.dueDate,status:account.status
    })).sort((a,b)=>b.amount-a.amount);
    const openPayable=payables.map(account=>({
      id:account.id,description:account.description,customerId:account.customerId,supplierId:account.supplierId,
      amount:money(Math.max(0,num(account.amount)-num(account.paidAmount))),dueDate:account.dueDate,status:account.status
    })).sort((a,b)=>b.amount-a.amount);
    const accountNow=today.getTime();
    const periodAmount=(rows:any[],days:number)=>rows.filter(x=>new Date(x.dueDate).getTime()>=accountNow&&new Date(x.dueDate).getTime()<accountNow+days*86400000).reduce((sum,x)=>sum+num(x.amount),0);
    const receivableFuture30=periodAmount(openReceivable,30);
    const receivableFuture60=periodAmount(openReceivable,60)-receivableFuture30;
    const receivableFuture90=periodAmount(openReceivable,90)-periodAmount(openReceivable,60);
    const payableFuture30=periodAmount(openPayable,30);
    const payableFuture60=periodAmount(openPayable,60)-payableFuture30;
    const payableFuture90=periodAmount(openPayable,90)-periodAmount(openPayable,60);
    const receivableConcentration=openReceivable.slice(0,10);
    const payableConcentration=openPayable.slice(0,10);

    const receivablePending=receivables.filter(account=>account.status==="PENDENTE");
    const receivablePartial=receivables.filter(account=>account.status==="PARCIAL");
    const payablePending=payables.filter(account=>account.status==="PENDENTE");
    const payablePartial=payables.filter(account=>account.status==="PARCIAL");

    const periodBucket=(rows:any[])=>{
      const buckets={
        vencido:{receber:0,pagar:0},
        ate30:{receber:0,pagar:0},
        de31a60:{receber:0,pagar:0},
        de61a90:{receber:0,pagar:0}
      };
      rows.forEach(row=>{
        if(!row.dueDate)return;
        const outstandingAmount=Math.max(0,num(row.amount)-num(row.paidAmount));
        if(outstandingAmount<=0)return;
        const days=Math.floor((startOfBusinessDay(new Date(row.dueDate)).getTime()-accountNow)/86400000);
        const side=row.type==="RECEBER"?"receber":"pagar";
        if(days<0)buckets.vencido[side]+=outstandingAmount;
        else if(days<=30)buckets.ate30[side]+=outstandingAmount;
        else if(days<=60)buckets.de31a60[side]+=outstandingAmount;
        else if(days<=90)buckets.de61a90[side]+=outstandingAmount;
      });
      return Object.fromEntries(Object.entries(buckets).map(([key,value])=>[
        key,
        {
          receber:money(value.receber),
          pagar:money(value.pagar),
          saldoProjetado:money(value.receber-value.pagar)
        }
      ]));
    };

    const situacaoPorPeriodo=periodBucket([
      ...receivables.map(row=>({...row,type:"RECEBER"})),
      ...payables.map(row=>({...row,type:"PAGAR"}))
    ]);

    const receivable=outstanding(receivables);
    const payable=outstanding(payables);
    const overdueReceivable=overdueAccounts
      .filter(account=>account.type==="RECEBER")
      .reduce((sum,account)=>sum+Math.max(0,num(account.amount)-num(account.paidAmount)),0);
    const overduePayable=overdueAccounts
      .filter(account=>account.type==="PAGAR")
      .reduce((sum,account)=>sum+Math.max(0,num(account.amount)-num(account.paidAmount)),0);
    const delinquencyAccounts=overdueAccounts
      .filter(account=>account.type==="RECEBER")
      .map(account=>({
        id:account.id,
        customerId:account.customerId||null,
        customerName:account.customer?.name||"Cliente não identificado",
        description:account.description,
        dueDate:account.dueDate,
        status:account.status,
        amount:money(Math.max(0,num(account.amount)-num(account.paidAmount)))
      }))
      .filter(account=>account.amount>0);

    const delinquencyAging={
      ate30:{quantidade:0,valor:0},
      de31a60:{quantidade:0,valor:0},
      de61a90:{quantidade:0,valor:0},
      acima90:{quantidade:0,valor:0}
    };
    let weightedOverdueDays=0;
    let overdueExposureForAverage=0;
    delinquencyAccounts.forEach(account=>{
      const days=Math.max(1,Math.floor((accountNow-startOfBusinessDay(new Date(account.dueDate)).getTime())/86400000));
      if(days<=30){
        delinquencyAging.ate30.quantidade++;
        delinquencyAging.ate30.valor+=account.amount;
      }else if(days<=60){
        delinquencyAging.de31a60.quantidade++;
        delinquencyAging.de31a60.valor+=account.amount;
      }else if(days<=90){
        delinquencyAging.de61a90.quantidade++;
        delinquencyAging.de61a90.valor+=account.amount;
      }else{
        delinquencyAging.acima90.quantidade++;
        delinquencyAging.acima90.valor+=account.amount;
      }
      weightedOverdueDays+=days*account.amount;
      overdueExposureForAverage+=account.amount;
    });
    Object.values(delinquencyAging).forEach(bucket=>{
      bucket.valor=money(bucket.valor);
    });
    const averageDaysOverdue=overdueExposureForAverage>0?money(weightedOverdueDays/overdueExposureForAverage):0;

    const delinquencyCustomerMap=new Map<string,{customerId:string|null,customerName:string,quantidade:number,valor:number}>();
    delinquencyAccounts.forEach(account=>{
      const key=account.customerId||"SEM_CLIENTE";
      const current=delinquencyCustomerMap.get(key)||{
        customerId:account.customerId||null,
        customerName:account.customerName,
        quantidade:0,
        valor:0
      };
      current.quantidade++;
      current.valor+=account.amount;
      delinquencyCustomerMap.set(key,current);
    });
    const delinquencyByCustomer=Array.from(delinquencyCustomerMap.values())
      .map(item=>({...item,valor:money(item.valor)}))
      .sort((a,b)=>b.valor-a.valor)
      .slice(0,10);

    const delinquencyRate=receivable>0?money((overdueReceivable/receivable)*100):0;
    const capitalDeGiro=money(receivable-payable);
    const capitalDeGiroAjustado=money(capitalDeGiro-overdueReceivable);
    const delinquencyImpactOnCapital=capitalDeGiro>0?money((overdueReceivable/capitalDeGiro)*100):null;

    const delinquencyEvolution:any[]=[];
    for(let idx=11;idx>=0;idx--){
      const month=new Date(now);
      month.setDate(1);
      month.setMonth(month.getMonth()-idx);
      const year=month.getFullYear();
      const monthIndex=month.getMonth();
      const rows=delinquencyAccounts.filter(account=>{
        const due=new Date(account.dueDate);
        return due.getFullYear()===year&&due.getMonth()===monthIndex;
      });
      delinquencyEvolution.push({
        month:year+"-"+String(monthIndex+1).padStart(2,"0"),
        quantidade:rows.length,
        valor:money(rows.reduce((sum,row)=>sum+row.amount,0))
      });
    }

    const delinquencyAlerts:Array<{severity:"CRITICO"|"ATENCAO"|"INFORMATIVO";indicator:string;message:string}>=[];



    const cashBalance=cashSessions.reduce((total,session)=>{
      const entries=(session.movements||[])
        .filter(m=>["ENTRADA","REFORCO"].includes(m.kind))
        .reduce((sum,m)=>sum+num(m.amount),0);
      const exits=(session.movements||[])
        .filter(m=>["SAIDA","SANGRIA"].includes(m.kind))
        .reduce((sum,m)=>sum+num(m.amount),0);
      return total+num(session.openingCash)+entries-exits;
    },0);

    const todaySales=sales.filter(sale=>{
      const created=new Date(sale.createdAt);
      return created>=today&&created<tomorrow;
    });

    const supplierMap=new Map<string,{name:string,products:number,payable:number,overdue:number}>();
    suppliers.forEach(supplier=>{
      supplierMap.set(supplier.id,{
        name:supplier.name,
        products:supplier.products.length,
        payable:0,
        overdue:0
      });
    });
    supplierAccounts.forEach(account=>{
      if(!account.supplierId)return;
      const current=supplierMap.get(account.supplierId);
      if(!current)return;
      const open=Math.max(0,num(account.amount)-num(account.paidAmount));
      current.payable+=open;
      if(new Date(account.dueDate)<today)current.overdue+=open;
    });

    const totalSupplierPayable=Array.from(supplierMap.values()).reduce((sum,item)=>sum+item.payable,0);
    const supplierIndicators=Array.from(supplierMap.entries())
      .map(([id,value])=>({
        id,
        name:value.name,
        products:value.products,
        payable:money(value.payable),
        overdue:money(value.overdue),
        shareOfPayable:totalSupplierPayable>0?money((value.payable/totalSupplierPayable)*100):0
      }))
      .sort((a,b)=>b.payable-a.payable);

    const suppliersWithoutProducts=supplierIndicators.filter(item=>item.products===0);
    const supplierPayable30=supplierAccounts.filter(account=>account.supplierId&&new Date(account.dueDate)>=today&&new Date(account.dueDate)<new Date(today.getTime()+30*86400000)).reduce((sum,account)=>sum+Math.max(0,num(account.amount)-num(account.paidAmount)),0);
    const supplierPayable60=supplierAccounts.filter(account=>account.supplierId&&new Date(account.dueDate)>=new Date(today.getTime()+30*86400000)&&new Date(account.dueDate)<new Date(today.getTime()+60*86400000)).reduce((sum,account)=>sum+Math.max(0,num(account.amount)-num(account.paidAmount)),0);
    const supplierPayable90=supplierAccounts.filter(account=>account.supplierId&&new Date(account.dueDate)>=new Date(today.getTime()+60*86400000)&&new Date(account.dueDate)<new Date(today.getTime()+90*86400000)).reduce((sum,account)=>sum+Math.max(0,num(account.amount)-num(account.paidAmount)),0);

    const alerts:Array<{
      severity:"CRITICO"|"ATENCAO"|"INFORMATIVO";
      indicator:string;
      message:string;
    }>=[];

    if(negativeStock.length>0){
      alerts.push({
        severity:"CRITICO",
        indicator:"estoque",
        message:`${negativeStock.length} produto(s) estão com estoque negativo.`
      });
    }
    if(overdueReceivable>0){
      delinquencyAlerts.push({
        severity:"CRITICO",
        indicator:"inadimplencia",
        message:`Há ${money(overdueReceivable).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})} em contas a receber vencidas, distribuídas em ${delinquencyAccounts.length} título(s).`
      });
    }
    if(delinquencyRate>=10){
      delinquencyAlerts.push({
        severity:"ATENCAO",
        indicator:"inadimplencia",
        message:`A inadimplência representa ${delinquencyRate.toFixed(1).replace(".",",")}% do saldo de contas a receber em aberto.`
      });
    }
    if(delinquencyAging.acima90.quantidade>0){
      delinquencyAlerts.push({
        severity:"ATENCAO",
        indicator:"inadimplencia",
        message:`${delinquencyAging.acima90.quantidade} título(s) vencido(s) há mais de 90 dias totalizam ${money(delinquencyAging.acima90.valor)}.`
      });
    }
    if(payable>receivable&&payable>0){
      alerts.push({
        severity:"ATENCAO",
        indicator:"capital_de_giro",
        message:"O saldo em aberto de contas a pagar supera o saldo em contas a receber."
      });
    }
    if(zeroStock.length>0){
      alerts.push({
        severity:"ATENCAO",
        indicator:"estoque",
        message:`${zeroStock.length} produto(s) ativos estão sem estoque.`
      });
    }
    if(stockMovementsWithoutLotLinks>0){
      alerts.push({
        severity:"ATENCAO",
        indicator:"movimentos_sem_lote",
        message:`${stockMovementsWithoutLotLinks} movimentação(ões) sem vínculo com lotes; saldo líquido histórico fora dos lotes: ${quantityWithoutLotLinks>0?"+":""}${quantityWithoutLotLinks.toLocaleString("pt-BR",{maximumFractionDigits:3})} unidade(s). O saldo atual considera somente os lotes ativos.`
      });
    }
    if(lowStock.length>0){
      alerts.push({
        severity:"ATENCAO",
        indicator:"estoque",
        message:`${lowStock.length} produto(s) estão no nível mínimo ou abaixo dele.`
      });
    }
    if(suppliersWithoutProducts.length>0){
      alerts.push({
        severity:"INFORMATIVO",
        indicator:"fornecedores",
        message:`${suppliersWithoutProducts.length} fornecedor(es) ativo(s) não possuem produtos vinculados.`
      });
    }
    if(supplierIndicators.length>0&&totalSupplierPayable>0){
      const topShare=supplierIndicators[0].shareOfPayable;
      if(topShare>=50){
        alerts.push({
          severity:"ATENCAO",
          indicator:"fornecedores",
          message:`O maior fornecedor concentra ${topShare.toFixed(1).replace(".",",")}% dos compromissos em aberto vinculados a fornecedores.`
        });
      }
    }
    if(saleTotal>0&&grossMarginPercent<20){
      alerts.push({
        severity:"ATENCAO",
        indicator:"margem",
        message:`A margem bruta do mês está em ${grossMarginPercent.toFixed(1).replace(".",",")}%.`
      });
    }
    if(saleTotal===0){
      alerts.push({
        severity:"INFORMATIVO",
        indicator:"faturamento",
        message:"Não há faturamento registrado no período atual."
      });
    }

    const intelligence:Array<{
      id:string;
      severity:"CRITICO"|"ATENCAO"|"INFORMATIVO";
      priority:number;
      category:string;
      title:string;
      evidence:string;
      approach:string;
      relatedIndicators:string[];
    }>=[];

    const addIntelligence=(
      id:string,
      severity:"CRITICO"|"ATENCAO"|"INFORMATIVO",
      priority:number,
      category:string,
      title:string,
      evidence:string,
      approach:string,
      relatedIndicators:string[]
    )=>intelligence.push({id,severity,priority,category,title,evidence,approach,relatedIndicators});

    const currentSalesVariation=previousTotal>0?((saleTotal-previousTotal)/previousTotal)*100:null;
    const capitalAdjustedNegative=capitalDeGiroAjustado<0;
    const receivable30=receivableFuture30;
    const payable30=payableFuture30;
    const topSupplierShare=totalSupplierPayable>0?(supplierIndicators[0]?.shareOfPayable||0):0;
    const criticalStockWithSales=criticalStock.filter(item=>num(item.soldThisMonth)>0).length;

    if(capitalAdjustedNegative){
      addIntelligence(
        "CAPITAL_INADIMPLENCIA",
        "CRITICO",
        100,
        "FINANCEIRO",
        "Capital de giro ajustado comprometido",
        `Capital de giro de ${money(capitalDeGiro)}; após descontar ${money(overdueReceivable)} vencidos a posição ajustada é ${money(capitalDeGiroAjustado)}.`,
        "Priorizar recebimentos vencidos, revisar compromissos próximos e preservar caixa antes de assumir novas obrigações.",
        ["contas","inadimplencia","caixa"]
      );
    }else if(payable>receivable&&payable>0){
      addIntelligence(
        "CAPITAL_COMPROMETIDO",
        "ATENCAO",
        85,
        "FINANCEIRO",
        "Contas a pagar superam contas a receber",
        `Há ${money(payable)} a pagar contra ${money(receivable)} a receber, gerando capital de giro de ${money(capitalDeGiro)}.`,
        "Revisar o calendário de vencimentos e alinhar cobranças com os compromissos financeiros.",
        ["contas","caixa"]
      );
    }

    if(overdueReceivable>0&&delinquencyImpactOnCapital!==null&&delinquencyImpactOnCapital>=50){
      addIntelligence(
        "INADIMPLENCIA_CAPITAL",
        "CRITICO",
        95,
        "INADIMPLENCIA",
        "Inadimplência com impacto elevado sobre o capital de giro",
        `Vencidos de ${money(overdueReceivable)} representam ${delinquencyImpactOnCapital.toFixed(1).replace(".",",")}% do capital de giro atual.`,
        "Concentrar a rotina de cobrança nos maiores vencidos e acompanhar diariamente a recuperação dos valores.",
        ["inadimplencia","contas","capitalDeGiro"]
      );
    }

    if(receivable30<payable30&&payable30>0){
      addIntelligence(
        "FLUXO_30_DIAS",
        "ATENCAO",
        80,
        "FINANCEIRO",
        "Compromissos dos próximos 30 dias superam os recebimentos previstos",
        `Próximos 30 dias: ${money(receivable30)} a receber contra ${money(payable30)} a pagar; saldo projetado de ${money(receivable30-payable30)}.`,
        "Conferir vencimentos, acelerar cobranças elegíveis e revisar a programação de pagamentos.",
        ["contas","capitalDeGiro"]
      );
    }

    if(currentSalesVariation!==null&&currentSalesVariation<=-15&&marginVariationPoints<0){
      addIntelligence(
        "VENDAS_MARGEM",
        "ATENCAO",
        78,
        "VENDAS_E_MARGEM",
        "Queda de vendas acompanhada de redução da margem",
        `Faturamento variou ${currentSalesVariation.toFixed(1).replace(".",",")}% e a margem variou ${marginVariationPoints.toFixed(1).replace(".",",")} p.p. em relação ao mês anterior.`,
        "Separar os efeitos de volume, preço, custo e desconto antes de ajustar a estratégia comercial.",
        ["vendas","faturamento","margem"]
      );
    }else if(currentSalesVariation!==null&&currentSalesVariation<=-15){
      addIntelligence(
        "QUEDA_VENDAS",
        "ATENCAO",
        65,
        "VENDAS",
        "Queda relevante do faturamento mensal",
        `O faturamento atual está ${Math.abs(currentSalesVariation).toFixed(1).replace(".",",")}% abaixo do mês anterior.`,
        "Investigar volume de vendas, ticket médio, mix e concentração por vendedor antes de intervir na operação.",
        ["vendas","faturamento"]
      );
    }

    if(saleTotal>0&&grossMarginPercent<20){
      addIntelligence(
        "MARGEM_BAIXA",
        "ATENCAO",
        72,
        "MARGEM",
        "Margem bruta abaixo do limite de acompanhamento",
        `A margem bruta do mês está em ${grossMarginPercent.toFixed(1).replace(".",",")}% sobre ${money(saleTotal)} de faturamento.`,
        "Revisar custos, descontos e produtos de menor margem antes de ampliar descontos comerciais.",
        ["margem","faturamento","vendas"]
      );
    }

    if(criticalStockWithSales>0){
      addIntelligence(
        "ESTOQUE_VENDAS",
        "ATENCAO",
        70,
        "ESTOQUE_E_VENDAS",
        "Itens críticos de estoque já apresentam vendas no mês",
        `${criticalStockWithSales} item(ns) em situação crítica de estoque tiveram vendas no período atual.`,
        "Priorizar a conferência e reposição dos itens críticos que já demonstram demanda.",
        ["estoque","vendas"]
      );
    }

    if(topSupplierShare>=50&&supplierPayable30>0){
      addIntelligence(
        "FORNECEDOR_CONCENTRACAO",
        "ATENCAO",
        68,
        "FORNECEDORES",
        "Concentração de compromissos em um fornecedor com vencimentos próximos",
        `O maior fornecedor concentra ${topSupplierShare.toFixed(1).replace(".",",")}% dos compromissos vinculados a fornecedores; ${money(supplierPayable30)} vencem nos próximos 30 dias.`,
        "Acompanhar o compromisso concentrado junto ao fluxo de caixa e avaliar a programação de pagamentos.",
        ["fornecedores","contas","caixa"]
      );
    }

    if(supplierIndicators.some(item=>item.overdue>0)&&capitalDeGiro<0){
      addIntelligence(
        "FORNECEDOR_CAPITAL",
        "ATENCAO",
        82,
        "FORNECEDORES_E_FINANCEIRO",
        "Compromissos vencidos com fornecedores em cenário de capital de giro negativo",
        `Existem ${money(supplierIndicators.reduce((sum,item)=>sum+item.overdue,0))} vencidos com fornecedores e o capital de giro está em ${money(capitalDeGiro)}.`,
        "Priorizar a conciliação dos vencimentos e organizar pagamentos conforme o caixa e a criticidade operacional.",
        ["fornecedores","contas","capitalDeGiro"]
      );
    }

    if(intelligence.length===0){
      addIntelligence(
        "ACOMPANHAMENTO_ROTINA",
        "INFORMATIVO",
        10,
        "CONSOLIDADO",
        "Nenhum cruzamento crítico acionado pelos critérios atuais",
        "Os indicadores das fases 6.3–6.10 não produziram uma combinação que ultrapasse os limiares de atenção configurados.",
        "Manter o acompanhamento periódico e revisar os indicadores quando houver mudança relevante no período.",
        ["faturamento","margem","estoque","contas","inadimplencia","fornecedores","vendas"]
      );
    }

    intelligence.sort((a,b)=>b.priority-a.priority);

    return NextResponse.json({
      ok:true,
      generatedAt:now.toISOString(),
      period:{
        currentMonthStart:effectiveMonthStart.toISOString(),
        currentMonthEnd:tomorrow.toISOString(),
        previousMonthStart:effectivePreviousMonthStart.toISOString()
      },
      faturamento:{
        total:money(saleTotal),
        vendas:sales.length,
        ticketMedio:money(sales.length?saleTotal/sales.length:0),
        hoje:money(todaySales.reduce((sum,sale)=>sum+num(sale.total),0)),
        mesAnterior:money(previousTotal),
        variacaoPercentual:previousTotal>0?money(((saleTotal-previousTotal)/previousTotal)*100):null
      },
      margem:{
        custo:money(saleCost),
        margemBruta:money(grossMargin),
        margemBrutaPercentual:money(grossMarginPercent),
        margemMesAnterior:money(previousMargin),
        margemMesAnteriorPercentual:money(previousMarginPercent),
        variacaoPontosPercentuais:money(marginVariationPoints),
        variacaoPercentual:marginVariationPercent===null?null:money(marginVariationPercent),
        descontos:money(discountTotal),
        descontoPercentual:money(discountPercent),
        descontoMesAnterior:money(previousDiscountTotal),
        produtosInsuficientes:insufficientMarginProducts,
        produtosAbaixoDoCusto:belowCostProducts
      },
      estoque:{
        movimentosSemVinculo:stockMovementsWithoutLotLinks,
        saldoLiquidoMovimentosSemVinculo:money(quantityWithoutLotLinks),
        produtosAtivos:stock.length,
        produtosComControleDeEstoque:controlledStock.length,
        produtosSemControleDeEstoque:stock.length-controlledStock.length,
        estoqueBaixo:lowStock.length,
        estoqueZero:zeroStock.length,
        estoqueNegativo:negativeStock.length,
        valorCusto:money(controlledStock.reduce((sum,item)=>sum+item.stockCost,0)),
        valorVenda:money(controlledStock.reduce((sum,item)=>sum+item.stockRetail,0)),
        itensCriticos:criticalStock,
        reposicaoNecessaria:replenishment,
        coberturaCritica:stockCoverage
      },
      contas:{
        receber:money(receivable),
        pagar:money(payable),
        capitalDeGiro,
        inadimplencia:{
          total:money(overdueReceivable),
          titulos:delinquencyAccounts.length,
          percentualSobreReceber:delinquencyRate,
          mediaDiasAtraso:averageDaysOverdue,
          faixas:delinquencyAging,
          concentracaoClientes:delinquencyByCustomer,
          evolucaoPorVencimento:delinquencyEvolution,
          impactoCapitalDeGiro:delinquencyImpactOnCapital,
          capitalDeGiroAjustado:capitalDeGiroAjustado,
          alertas:delinquencyAlerts
        },
        receberVencido:money(overdueReceivable),
        pagarVencido:money(overduePayable),
        titulosVencidos:overdueAccounts.length,
        titulosReceber:openReceivable.length,
        titulosPagar:openPayable.length,
        pendentesReceber:receivablePending.length,
        parciaisReceber:receivablePartial.length,
        pendentesPagar:payablePending.length,
        parciaisPagar:payablePartial.length,
        valorPendentesReceber:money(outstanding(receivablePending)),
        valorParciaisReceber:money(outstanding(receivablePartial)),
        valorPendentesPagar:money(outstanding(payablePending)),
        valorParciaisPagar:money(outstanding(payablePartial)),
        futuro:{
          receber30:money(receivableFuture30),receber60:money(receivableFuture60),receber90:money(receivableFuture90),
          pagar30:money(payableFuture30),pagar60:money(payableFuture60),pagar90:money(payableFuture90)
        },
        situacaoPorPeriodo,
        concentracaoReceber:receivableConcentration,
        concentracaoPagar:payableConcentration
      },
      caixa:{
        aberto:cashSessions.length>0,
        sessoesAbertas:cashSessions.length,
        saldo:money(cashBalance)
      },
      fornecedores:{
        ativos:suppliers.length,
        comProdutos:suppliers.filter(supplier=>supplier.products.length>0).length,
        semProdutos:suppliersWithoutProducts.length,
        semProdutosDetalhes:suppliersWithoutProducts.map(item=>({id:item.id,name:item.name,products:item.products,payable:item.payable,overdue:item.overdue})),
        totalAPararFornecedores:money(totalSupplierPayable),
        vencido:money(supplierIndicators.reduce((sum,item)=>sum+item.overdue,0)),
        concentracao:supplierIndicators.slice(0,10),
        maioresCompromissos:supplierIndicators.slice(0,10),
        futuro:{ate30:money(supplierPayable30),de31a60:money(supplierPayable60),de61a90:money(supplierPayable90)}
      },
      vendas:{
        total:sales.length,
        canceladasExcluidas:true,
        vendedoresComVenda:new Set(sales.map(sale=>sale.sellerId).filter(Boolean)).size
      },
      inteligenciaGerencial:intelligence,
      alertas:[...delinquencyAlerts,...alerts]
    });
  }catch(error){
    return apiError(error,"Não foi possível gerar os indicadores gerenciais.");
  }
}
