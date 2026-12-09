import {NextResponse} from "next/server";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {businessMonthKey} from "@/lib/business-time";

class SettlementIdempotencyConflictError extends Error {}

const money=(v:any)=>Number(v||0);
const DEFAULT_SALARY_RULES=[
  {maxRevenue:8000,salary:1500,label:"Base de recuperação"},
  {maxRevenue:9999.99,salary:1800,label:"Recuperação"},
  {maxRevenue:11999.99,salary:2000,label:"Estabilização"},
  {maxRevenue:14999.99,salary:2300,label:"Crescimento"},
  {maxRevenue:null,salary:2500,label:"Crescimento consolidado"}
];
const DEFAULT_TAX_RULES={
  minimumWage:1621,
  inssCap:8475.55,
  ownerInssRate:0.11,
  employerInssRate:0.20,
  fgtsRate:0.08,
  irrfSimplified:607.20,
  irrfBrackets:[
    {max:2428.80,rate:0,deduction:0},
    {max:2826.65,rate:0.075,deduction:182.16},
    {max:3751.05,rate:0.15,deduction:394.16},
    {max:4664.68,rate:0.225,deduction:675.49},
    {max:null,rate:0.275,deduction:908.73}
  ],
  irrfReduction:[
    {maxIncome:5000,fn:"minTax"},
    {maxIncome:7350,fn:"978.62-0.133145xIncome"},
    {maxIncome:null,fn:"none"}
  ]
};
const progressiveInss2026=(gross:number)=>{
  const v=Math.max(0,Math.min(gross,8475.55));
  const bands=[
    {max:1621,rate:.075},{max:2902.84,rate:.09},{max:4354.27,rate:.12},{max:8475.55,rate:.14}
  ];
  let prev=0,total=0;
  for(const b of bands){const part=Math.max(0,Math.min(v,b.max)-prev);total+=part*b.rate;prev=b.max;if(v<=b.max)break}
  return Math.round(total*100)/100;
};
const calculateIrrf2026=(gross:number,inss:number)=>{
  const base=Math.max(0,gross-inss);
  const taxable=Math.max(0,base-607.20);
  const b=DEFAULT_TAX_RULES.irrfBrackets.find((x:any)=>x.max===null||taxable<=x.max);
  if(!b)return 0;
  const raw=Math.max(0,taxable*b.rate-b.deduction);
  let reduction=0;
  if(gross<=5000) reduction=Math.min(raw,312.89);
  else if(gross<=7350) reduction=Math.min(raw,Math.max(0,978.62-(0.133145*gross)));
  return Math.round(Math.max(0,raw-reduction)*100)/100;
};
const computePayroll=(gross:number,type:string,regime:string,other=0)=>{
  const owner=type==="PROLABORE";
  const inss=owner && regime==="SIMEI" ? 0 : owner ? Math.min(gross,8475.55)*.11 : progressiveInss2026(gross);
  const irrf=calculateIrrf2026(gross,inss);
  const fgts=owner?0:gross*.08;
  const employerInss=(owner && regime==="SIMEI")?0:(owner?gross*.20:0);
  const net=Math.max(0,gross-inss-irrf-other);
  const total=gross+fgts+employerInss;
  return {inss:Math.round(inss*100)/100,irrf,fgts:Math.round(fgts*100)/100,employerInss:Math.round(employerInss*100)/100,net:Math.round(net*100)/100,totalCost:Math.round(total*100)/100};
};
const payrollDefaults=()=>({ownerName:"Moni Becker",ownerRole:"Proprietária / Administradora",recommendationMode:"MEDIA_6_MESES",reservePercent:10,salaryRules:DEFAULT_SALARY_RULES,taxRules:DEFAULT_TAX_RULES});


export async function GET(req:Request){
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "financeiro");
    const now=new Date();
    const localParts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
    const localPart=(type:string)=>Number(localParts.find(part=>part.type===type)?.value||0);
    const localYear=localPart("year"),localMonth=localPart("month"),localDay=localPart("day");
    // São Paulo uses UTC-3. These boundaries match the month shown in the Vendas tab.
    const monthStart=new Date(Date.UTC(localYear,localMonth-1,1,3));
    const nextMonthStart=new Date(Date.UTC(localYear,localMonth,1,3));
    const todayStart=new Date(Date.UTC(localYear,localMonth-1,localDay,3));
    const tomorrowStart=new Date(todayStart.getTime()+24*60*60*1000);
    const operationalStart=new Date(Date.UTC(2026,9,17,3));
    const effectiveMonthStart=monthStart<operationalStart&&nextMonthStart>operationalStart?operationalStart:monthStart;
    const [accounts,sales,monthlySalesAggregate,todayPayments,allReceivedPayments,openCash,methods,payrollSettings,fiscalConfig,payrollRecords,legacySales,legacyAggregates,operationalMonthlySales,historicalText]=await Promise.all([
      db.account.findMany({orderBy:{dueDate:"asc"},take:200,include:{customer:{select:{id:true,name:true}},supplier:{select:{id:true,name:true}},sale:{select:{number:true}},settlements:{orderBy:{paidAt:"desc"},include:{paymentMethod:{select:{name:true}}}}}}),
      db.sale.findMany({where:{canceled:false},orderBy:{createdAt:"desc"},take:100}),
      db.sale.aggregate({where:{canceled:false,createdAt:{gte:effectiveMonthStart,lt:nextMonthStart}},_count:{_all:true},_sum:{total:true}}),
      db.payment.aggregate({where:{reversedAt:null,paidAt:{gte:todayStart,lt:tomorrowStart},sale:{is:{canceled:false}}},_sum:{amount:true}}),
      db.payment.aggregate({where:{reversedAt:null,sale:{is:{canceled:false}}},_sum:{amount:true}}),
      db.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}}),
      db.paymentMethod.findMany({where:{active:true},orderBy:{name:"asc"}}),
      db.payrollSettings.findFirst({orderBy:{updatedAt:"desc"}}),
      db.fiscalConfig.findFirst({where:{active:true},orderBy:{updatedAt:"desc"}}),
      db.payrollRecord.findMany({orderBy:{competence:"desc"},take:60}),
      db.legacyRecord.findMany({where:{collectionKey:"Venda",source:"BEEPSTART"},select:{payload:true}}),
      db.legacyRecord.findMany({where:{collectionKey:"FATURAMENTO_MENSAL",source:"BEEPSTART_AGREGADO"},select:{payload:true}}),
      db.sale.findMany({where:{canceled:false,createdAt:{gte:new Date(Date.UTC(2026,9,17,3))}},select:{createdAt:true,total:true}}),
      readFile(join(process.cwd(),"public","beepstart-historico-mensal.json"),"utf8").catch(()=>"{\"monthly\":[]}")
    ]);
    let settings=payrollSettings;
    if(!settings){
      settings=await db.payrollSettings.create({data:payrollDefaults()});
    }
    const monthlyMap=new Map<string,{month:string,revenue:number,sales:number}>();
    const addSale=(dateValue:any,revenue:number)=>{
      const d=new Date(dateValue); if(Number.isNaN(d.getTime())) return;
      const key=businessMonthKey(d);
      const row=monthlyMap.get(key)||{month:key,revenue:0,sales:0}; row.revenue+=revenue; row.sales+=1; monthlyMap.set(key,row);
    };
    const aggregateMonths=new Set<string>();
    legacyAggregates.forEach((r:any)=>{
      const p=r.payload||{};
      const month=String(p.month||"");
      const revenue=Number(p.total||0);
      if(/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&Number.isFinite(revenue)&&revenue>=0){
        aggregateMonths.add(month);
        const row=monthlyMap.get(month)||{month,revenue:0,sales:0};
        row.revenue=money(revenue);
        row.sales=0;
        monthlyMap.set(month,row);
      }
    });
    legacySales.forEach((r:any)=>{
      const p=r.payload||{}; if(p.cancelada) return;
      const dateValue=Number(p.data);
      const d=new Date(dateValue);
      const month=Number.isNaN(d.getTime())?"":businessMonthKey(d);
      if(aggregateMonths.has(month)) return;
      const revenue=Object.values((p.valoresIDs||{}) as Record<string,unknown>).reduce((a:number,v)=>a+Number(v||0),0);
      if(revenue>0)addSale(dateValue,revenue);
    });
    sales.forEach((s:any)=>{
      const d=new Date(s.createdAt);
      const month=businessMonthKey(d);
      if(!aggregateMonths.has(month))addSale(s.createdAt,money(s.total));
    });
    // During the additive tenant rollout organizationId is nullable on legacy rows.
    // Avoid Prisma nested relation joins on nullable composite tenant keys (NULL = NULL is not true).
    const saleIds=sales.map((sale:any)=>sale.id);
    const customerIds=[...new Set(sales.map((sale:any)=>sale.customerId).filter(Boolean))];
    const [salePayments,saleCustomers,openCashMovements]=await Promise.all([
      saleIds.length?db.payment.findMany({where:{saleId:{in:saleIds}},orderBy:{paidAt:"asc"}}):Promise.resolve([]),
      customerIds.length?db.customer.findMany({where:{id:{in:customerIds}},select:{id:true,name:true}}):Promise.resolve([]),
      openCash?db.cashMovement.findMany({where:{sessionId:openCash.id,organizationId:openCash.organizationId},orderBy:{createdAt:"desc"},take:100}):Promise.resolve([])
    ]);
    const methodIds=[...new Set(salePayments.map((payment:any)=>payment.methodId).filter(Boolean))];
    const paymentMethods=methodIds.length?await db.paymentMethod.findMany({where:{id:{in:methodIds}},select:{id:true,name:true}}):[];
    const methodNames=new Map(paymentMethods.map((method:any)=>[method.id,method.name]));
    const customerNames=new Map(saleCustomers.map((customer:any)=>[customer.id,customer.name]));
    const openCashWithMovements=openCash?{...openCash,movements:openCashMovements}:null;
    const paymentsBySale=new Map<string,any[]>();
    for(const payment of salePayments){const list=paymentsBySale.get(payment.saleId)||[];list.push({...payment,method:{name:methodNames.get(payment.methodId)||""}});paymentsBySale.set(payment.saleId,list);}
    const salesWithPayments=sales.map((sale:any)=>({...sale,customer:sale.customerId?{name:customerNames.get(sale.customerId)||""}:null,payments:paymentsBySale.get(sale.id)||[]}));
    const closedMonths:number[]=[];
    for(let i=1;i<=6;i++){const d=new Date(Date.UTC(localYear,localMonth-1-i,1));const key=businessMonthKey(d);closedMonths.push(monthlyMap.get(key)?.revenue||0)}
    const average6=closedMonths.reduce((a,b)=>a+b,0)/6;
    const currentKey=businessMonthKey(now);
    const currentRevenue=monthlyMap.get(currentKey)?.revenue||0;
    const rules=Array.isArray((settings as any).salaryRules)?(settings as any).salaryRules:DEFAULT_SALARY_RULES;
    const recommended=(rules.find((r:any)=>r.maxRevenue===null||average6<=Number(r.maxRevenue))||rules[rules.length-1]||DEFAULT_SALARY_RULES[0]);
    const capByPercent=average6*0.28;
    const recommendedSalary=Math.min(Number(recommended.salary),capByPercent>0?capByPercent:Number(recommended.salary));
    const payrollRecommendation={
      average6:Math.round(average6*100)/100,currentRevenue:Math.round(currentRevenue*100)/100,
      recommendedSalary:Math.floor(recommendedSalary/50)*50,bandLabel:recommended.label||"",
      capByPercent:Math.round(capByPercent*100)/100,reservePercent:Number((settings as any).reservePercent||10),
      warning:currentRevenue>0&&currentRevenue<average6*.5?"O faturamento do mês está abaixo de 50% da média de 6 meses. Evite elevar o pró-labore neste mês.":average6<8000?"Empresa em fase de recuperação: manter retirada conservadora.":"Faturamento compatível com a faixa de retirada configurada.",
      basis:"Média dos 6 meses fechados anteriores, com trava de até 28% da média.",
      regime:fiscalConfig?.taxRegime||"SIMEI"
    };
    const today=new Date(); today.setHours(0,0,0,0);
    const received=salePayments.filter((p:any)=>!p.reversedAt).reduce((a:number,p:any)=>a+money(p.amount),0);
    const receivable=accounts.filter(a=>a.type==="RECEBER"&&a.status!=="PAGO"&&a.status!=="CANCELADO"&&!a.writtenOffAt).reduce((a,x)=>a+Math.max(0,money(x.amount)-money(x.paidAmount)),0);
    const payable=accounts.filter(a=>a.type==="PAGAR"&&a.status!=="PAGO"&&a.status!=="CANCELADO").reduce((a,x)=>a+Math.max(0,money(x.amount)-money(x.paidAmount)),0);
    const writtenOff=accounts.filter(a=>a.type==="RECEBER"&&a.writtenOffAt).reduce((a,x)=>a+Math.max(0,money(x.amount)-money(x.paidAmount)),0);
    const dueToday=accounts.filter(a=>a.dueDate<=today&&a.status!=="PAGO"&&a.status!=="CANCELADO"&&!a.writtenOffAt);
    const todaySaleIds=new Set(sales.filter((s:any)=>s.createdAt>=today).map((s:any)=>s.id));
    const todayReceived=salePayments.filter((p:any)=>todaySaleIds.has(p.saleId)&&!p.reversedAt).reduce((a:number,p:any)=>a+money(p.amount),0);
    const cashMovements=openCashWithMovements?.movements||[];
    const cashIn=money(openCash?.openingCash)+cashMovements.filter(m=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((a,m)=>a+money(m.amount),0);
    const cashOut=cashMovements.filter(m=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((a,m)=>a+money(m.amount),0);
    const historicalPayload=JSON.parse(historicalText);
    const historicalMap=new Map<string,any>((historicalPayload?.monthly||[]).map((row:any)=>[String(row.month),{month:String(row.month),total:money(row.total),sales:money(row.sales),partial:Boolean(row.partial),source:"BeepStart backup"}]));
    const aggregateMap=new Map<string,any>();
    for(const record of legacyAggregates){const payload=(record.payload||{}) as Record<string,unknown>;const month=String(payload.month||"");if(!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month))continue;aggregateMap.set(month,{month,total:money(payload.total),sales:money(payload.sales),partial:false,source:"BeepStart agregado"});}
    const operationalMap=new Map<string,any>();
    for(const sale of operationalMonthlySales){const month=businessMonthKey(new Date(sale.createdAt));const row=operationalMap.get(month)||{month,total:0,sales:0,partial:false,source:"MB Óptica"};row.total+=money(sale.total);row.sales+=1;operationalMap.set(month,row);}
    const historicalMonths=[...new Set<string>([...historicalMap.keys(),...aggregateMap.keys(),...operationalMap.keys()])].sort();
    const historicalBillingRows=historicalMonths.map(month=>operationalMap.get(month)||aggregateMap.get(month)||historicalMap.get(month)).map((row:any)=>({...row,total:Math.round(money(row.total)*100)/100}));
    const historicalBilling={months:historicalBillingRows,total:Math.round(historicalBillingRows.reduce((sum:number,r:any)=>sum+r.total,0)*100)/100,source:"BeepStart + MB Óptica"};
    const params=new URL(req.url).searchParams;
    const integrityEntity=params.get("integridade")||"";
    const integrityId=params.get("id")||"";
    let integrityRecord:any=null;
    if(integrityId&&integrityEntity==="CashSession"){
      const session=await db.cashSession.findUnique({where:{id:integrityId}});
      if(session){
        const movements=await db.cashMovement.findMany({where:{sessionId:session.id,organizationId:session.organizationId},orderBy:{createdAt:"asc"}});
        const entries=movements.filter((m:any)=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((sum:number,m:any)=>sum+money(m.amount),0);
        const exits=movements.filter((m:any)=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((sum:number,m:any)=>sum+money(m.amount),0);
        const expected=money(session.openingCash)+entries-exits;
        integrityRecord={entity:"CashSession",id:session.id,session,movements,expected,closing:session.closingCash===null?null:money(session.closingCash),difference:session.closingCash===null?null:money(session.closingCash)-expected};
      }
    }else if(integrityId&&integrityEntity==="CashMovement"){
      const movement=await db.cashMovement.findUnique({where:{id:integrityId}});
      if(movement){
        const session=await db.cashSession.findUnique({where:{id:movement.sessionId}});
        const movements=session?await db.cashMovement.findMany({where:{sessionId:session.id,organizationId:session.organizationId},orderBy:{createdAt:"asc"}}):[];
        const linkedSale=movement.referenceId?await db.sale.findUnique({where:{id:movement.referenceId},select:{id:true,number:true,total:true,createdAt:true,canceled:true}}):null;
        const describedSaleNumber=String(movement.description||"").match(/venda\\s+#?(\\d+)/i)?.[1];
        const saleByNumber=!linkedSale&&describedSaleNumber?await db.sale.findUnique({where:{number:Number(describedSaleNumber)},select:{id:true,number:true,total:true,createdAt:true,canceled:true}}):null;
        integrityRecord={entity:"CashMovement",id:movement.id,movement,session,movements,linkedSale,saleByNumber,referenceExists:Boolean(linkedSale),referenceMismatch:Boolean(saleByNumber&&movement.referenceId!==saleByNumber.id)};
      }
    }
    return NextResponse.json({accounts,sales:salesWithPayments,methods,openCash:openCashWithMovements,integrityRecord,historicalBilling,payroll:{settings,payrollRecords,recommendation:payrollRecommendation,taxRules:(settings as any).taxRules||DEFAULT_TAX_RULES},summary:{receivable,payable,writtenOff,received,todayReceived,dueToday:dueToday.length,cashBalance:cashIn-cashOut,monthSalesCount:monthlySalesAggregate._count._all,monthRevenue:money(monthlySalesAggregate._sum.total),ticket:monthlySalesAggregate._count._all?money(monthlySalesAggregate._sum.total)/monthlySalesAggregate._count._all:0}});
  }catch(error){return apiError(error,"Não foi possível carregar o centro financeiro.")}
}

export async function POST(req:Request){
  let requestedIdempotencyKey = "";
  let requestedSettlementFingerprint = "";
  try{
    await requireRoleAndPermission(["ADMIN","GERENTE","FINANCEIRO"], "financeiro");
    const b=await req.json();
    if(b.action==="UPDATE_PAYROLL_SETTINGS"){
      const existing=await db.payrollSettings.findFirst({orderBy:{updatedAt:"desc"}});
      const data={
        ownerName:String(b.ownerName||"Moni Becker"),ownerRole:String(b.ownerRole||"Proprietária / Administradora"),
        recommendationMode:String(b.recommendationMode||"MEDIA_6_MESES"),reservePercent:Number(b.reservePercent??10),
        salaryRules:Array.isArray(b.salaryRules)?b.salaryRules:DEFAULT_SALARY_RULES,
        taxRules:b.taxRules||DEFAULT_TAX_RULES
      };
      const saved=existing?await db.payrollSettings.update({where:{id:existing.id},data}):await db.payrollSettings.create({data});
      return NextResponse.json(saved);
    }
    if(b.action==="CALCULATE_PAYROLL"){
      const gross=Number(b.grossAmount); if(!Number.isFinite(gross)||gross<=0) throw new Error("Remuneração bruta inválida");
      const fiscal=await db.fiscalConfig.findFirst({where:{active:true},orderBy:{updatedAt:"desc"}});
      const type=String(b.type||"PROLABORE"); const regime=String(fiscal?.taxRegime||"SIMEI");
      if(Number(b.grossAmount)<1621 && (type==="SALARIO" || (type==="PROLABORE" && regime!=="SIMEI"))) throw new Error("Para esta modalidade, a remuneração não pode ficar abaixo de R$ 1.621,00 na competência 2026.");
      return NextResponse.json({grossAmount:gross,...computePayroll(gross,type,regime,Number(b.otherDiscounts||0)),regime,type});
    }
    if(b.action==="CREATE_PAYROLL"){
      const gross=Number(b.grossAmount); if(!Number.isFinite(gross)||gross<=0) throw new Error("Remuneração bruta inválida");
      const fiscal=await db.fiscalConfig.findFirst({where:{active:true},orderBy:{updatedAt:"desc"}});
      const type=String(b.type||"PROLABORE")==="SALARIO"?"SALARIO":"PROLABORE";
      const regime=String(fiscal?.taxRegime||"SIMEI");
      if(gross<1621 && (type==="SALARIO" || (type==="PROLABORE" && regime!=="SIMEI"))) throw new Error("Para esta modalidade, a remuneração não pode ficar abaixo de R$ 1.621,00 na competência 2026.");
      const calc=computePayroll(gross,type,regime,Number(b.otherDiscounts||0));
      const competence=new Date(String(b.competence||""));
      if(Number.isNaN(competence.getTime())) throw new Error("Competência inválida");
      const record=await db.payrollRecord.create({data:{
        competence,personName:String(b.personName||"Moni Becker"),role:b.role||undefined,type,
        grossAmount:gross,inssAmount:calc.inss,irrfAmount:calc.irrf,otherDiscounts:Number(b.otherDiscounts||0),
        netAmount:calc.net,employerInss:calc.employerInss,fgtsAmount:calc.fgts,totalCost:calc.totalCost,
        status:"EMITIDA",paymentDate:b.paymentDate?new Date(b.paymentDate):undefined,notes:b.notes||undefined,
        ruleSnapshot:{regime,calculation:calc,basis:"Regras 2026 configuradas no MB Gestão"}
      }});
      return NextResponse.json(record,{status:201});
    }
    if(b.action==="PAY_PAYROLL"){
      const id=String(b.id||""); if(!id) throw new Error("Folha não informada");
      const record=await db.payrollRecord.update({where:{id},data:{status:"PAGA",paymentDate:b.paymentDate?new Date(b.paymentDate):new Date()}});
      return NextResponse.json(record);
    }
    if(b.action==="CANCEL_PAYROLL"){
      const id=String(b.id||""); if(!id) throw new Error("Folha não informada");
      const record=await db.payrollRecord.update({where:{id},data:{status:"CANCELADA"}});
      return NextResponse.json(record);
    }
    if(b.action==="WRITE_OFF_ACCOUNT"){
      const accountId=String(b.accountId||"");
      const reason=String(b.reason||"Inadimplência considerada incobrável").trim();
      if(!accountId) throw new Error("Conta não informada");
      if(!reason) throw new Error("Informe o motivo da baixa como perda");
      const account=await db.account.findUnique({where:{id:accountId}});
      if(!account) throw new Error("Conta não encontrada");
      if(account.type!=="RECEBER") throw new Error("Somente contas a receber podem ser baixadas como perda");
      if(account.status==="PAGO"||account.status==="CANCELADO") throw new Error("Esta conta não está disponível para baixa como perda");
      const remaining=Math.max(0,Number(account.amount)-Number(account.paidAmount));
      const updated=await db.account.update({where:{id:accountId},data:{writtenOffAt:new Date(),writtenOffReason:reason}});
      return NextResponse.json({account:updated,amountWrittenOff:remaining});
    }
    if(b.action==="CREATE_ACCOUNT"){
      const type=b.type==="PAGAR"?"PAGAR":"RECEBER";
      const validClassifications=new Set(["MERCADORIA_REVENDA","DESPESA_OPERACIONAL","IMPOSTO_TAXA","PROLABORE_RETIRADA","OUTRA_OBRIGACAO"]);
      const classification=String(b.classification||"OUTRA_OBRIGACAO");
      if(!validClassifications.has(classification)) throw new Error("Classificação financeira inválida");
      if(type==="RECEBER"&&classification!=="OUTRA_OBRIGACAO") throw new Error("Classificação de despesa só pode ser usada em contas a pagar");
      if(!b.description||!b.dueDate||!Number.isFinite(Number(b.amount))||Number(b.amount)<=0) throw new Error("Descrição, vencimento e valor são obrigatórios");
      const dueDate=new Date(b.dueDate);if(Number.isNaN(dueDate.getTime()))throw new Error("Data de vencimento inválida");
      const supplierId=b.supplierId?String(b.supplierId):undefined;
      if(type==="RECEBER"&&supplierId)throw new Error("Conta a receber não pode estar vinculada a fornecedor");
      if(type==="PAGAR"&&String(b.description).startsWith("Fornecedores")&&!supplierId)throw new Error("Selecione o fornecedor para este lançamento.");
      if(supplierId){const supplier=await db.supplier.findUnique({where:{id:supplierId,active:true}});if(!supplier)throw new Error("Fornecedor não encontrado ou inativo");}
      const account=await db.$transaction(async tx=>{
        const created=await tx.account.create({data:{type,classification:type==="PAGAR"?classification:"OUTRA_OBRIGACAO",description:String(b.description).trim(),customerId:b.customerId||undefined,supplierId,dueDate,amount:Number(b.amount),notes:b.notes?String(b.notes).trim():undefined}});
        if(type==="PAGAR") await tx.accountingEvent.create({data:{eventType:"SUPPLIER_EXPENSE_RECOGNIZED_"+classification,sourceType:"SUPPLIER",sourceId:created.id,idempotencyKey:"ACCOUNT_PAYABLE_CREATED:"+created.id,payload:{amount:Number(b.amount),entryDate:dueDate.toISOString(),description:String(b.description).trim(),classification,supplierId:supplierId||null,accountId:created.id}}});
        return created;
      });
      return NextResponse.json(account,{status:201});
    }
    if(b.action==="EDIT_ACCOUNT"){
      const accountId=String(b.accountId||"");if(!accountId)throw new Error("Título não informado");
      const existing=await db.account.findUnique({where:{id:accountId},include:{settlements:true}});if(!existing)throw new Error("Título não encontrado");
      if(existing.status==="CANCELADO"||existing.writtenOffAt)throw new Error("Título cancelado ou baixado como perda não pode ser editado");
      const amount=Number(b.amount);if(!Number.isFinite(amount)||amount<=0)throw new Error("Valor inválido");
      const dueDate=new Date(String(b.dueDate||""));if(Number.isNaN(dueDate.getTime()))throw new Error("Vencimento inválido");
      if(amount+0.001<Number(existing.paidAmount))throw new Error("O valor não pode ficar abaixo do total já liquidado");
      const type=b.type==="PAGAR"?"PAGAR":"RECEBER";const supplierId=b.supplierId?String(b.supplierId):undefined;const validClassifications=new Set(["MERCADORIA_REVENDA","DESPESA_OPERACIONAL","IMPOSTO_TAXA","PROLABORE_RETIRADA","OUTRA_OBRIGACAO"]);const classification=String(b.classification||existing.classification||"OUTRA_OBRIGACAO");if(!validClassifications.has(classification))throw new Error("Classificação financeira inválida");if(type==="RECEBER"&&classification!=="OUTRA_OBRIGACAO")throw new Error("Classificação de despesa só pode ser usada em contas a pagar");
      if(existing.settlements.length&&(type!==existing.type||String(supplierId||"")!==String(existing.supplierId||"")||String(b.customerId||"")!==String(existing.customerId||"")))throw new Error("Não é permitido trocar tipo, fornecedor ou cliente após existir liquidação");
      if(existing.saleId&&type!=="RECEBER")throw new Error("Título vinculado a venda não pode mudar de tipo");
      if(type==="RECEBER"&&supplierId)throw new Error("Conta a receber não pode estar vinculada a fornecedor");
      if(type==="PAGAR"&&String(b.description).startsWith("Fornecedores")&&!supplierId)throw new Error("Selecione o fornecedor para este lançamento.");
      if(supplierId){const supplier=await db.supplier.findUnique({where:{id:supplierId,active:true}});if(!supplier)throw new Error("Fornecedor não encontrado ou inativo");}
      const customerId=b.customerId?String(b.customerId):undefined;if(customerId){const customer=await db.customer.findUnique({where:{id:customerId,active:true}});if(!customer)throw new Error("Cliente não encontrado ou inativo");}
      const status=Number(existing.paidAmount)>0?(Number(existing.paidAmount)+0.001>=amount?"PAGO":"PARCIAL"):"PENDENTE";
      const updated=await db.account.update({where:{id:accountId},data:{type,classification:type==="PAGAR"?classification:"OUTRA_OBRIGACAO",description:String(b.description).trim(),supplierId,customerId,dueDate,amount,notes:b.notes?String(b.notes).trim():null,status}});return NextResponse.json(updated);
    }
    if(b.action==="CANCEL_LINKED_RECEIVABLE"){
      const accountId=String(b.accountId||"");
      const reason=String(b.reason||"Título duplicado de venda já recebida").trim();
      if(!accountId) throw new Error("Título não informado");
      const existing=await db.account.findUnique({where:{id:accountId},include:{settlements:true}});
      if(!existing) throw new Error("Título não encontrado");
      if(existing.type!=="RECEBER"||!existing.saleId) throw new Error("Ação permitida somente para conta a receber vinculada a uma venda");
      if(existing.status==="PAGO"||existing.status==="CANCELADO"||existing.writtenOffAt) throw new Error("Título já pago, cancelado ou baixado como perda");
      if(Number(existing.paidAmount)>0||existing.settlements.length>0) throw new Error("Título possui histórico de liquidações; não pode ser cancelado por esta ação");
      const updated=await db.account.update({where:{id:accountId},data:{status:"CANCELADO",notes:[existing.notes, "Cancelado em "+new Date().toISOString()+" — "+reason].filter(Boolean).join("\\n")}});
      return NextResponse.json({ok:true,account:updated});
    }
    if(b.action==="DELETE_ACCOUNT"){
      const accountId=String(b.accountId||"");if(!accountId)throw new Error("Título não informado");
      const existing=await db.account.findUnique({where:{id:accountId},include:{settlements:true}});if(!existing)throw new Error("Título não encontrado");
      if(existing.saleId)throw new Error("Este título está vinculado a uma venda e não pode ser excluído por aqui");
      if(Number(existing.paidAmount)>0||existing.settlements.length>0)throw new Error("Este título possui histórico de liquidações. Preserve o histórico e não o exclua.");
      if(existing.writtenOffAt)throw new Error("Título baixado como perda não pode ser excluído");
      await db.account.delete({where:{id:accountId}});return NextResponse.json({ok:true,id:accountId});
    }
    if(b.action==="SETTLE_ACCOUNT"){
      const accountId=String(b.accountId||""); const amount=Number(b.amount);
      const idempotencyKey=String(b.idempotencyKey||"").trim();
      requestedIdempotencyKey=idempotencyKey;
      if(!idempotencyKey||idempotencyKey.length>128) return NextResponse.json({error:"Chave de segurança da liquidação ausente. Atualize a tela e tente novamente."},{status:400});
      if(!accountId||!Number.isFinite(amount)||amount<=0) throw new Error("Conta e valor são obrigatórios");
      const cardMachineId=String(b.cardMachineId||"");const isCard=/cartão|cartao/i.test(String(b.method||""));const cardInstallments=Number(b.cardInstallments);const cardFeeRate=Number(b.cardFeeRate);
      if(isCard&&(!cardMachineId||!Number.isInteger(cardInstallments)||cardInstallments<1||!Number.isFinite(cardFeeRate)||cardFeeRate<0||cardFeeRate>100))throw new Error("Dados do cartão inválidos: maquininha, parcelas e taxa de 0 a 100% são obrigatórios");
      if(isCard){const machine=await db.cardMachine.findUnique({where:{id:cardMachineId}});if(!machine||!machine.active)throw new Error("Maquininha inválida ou inativa")}
      const cardFeeAmount=isCard?Number((amount*cardFeeRate/100).toFixed(2)):null;const cardNetAmount=isCard?Number((amount-cardFeeAmount!).toFixed(2)):null;
      requestedSettlementFingerprint=JSON.stringify({
        accountId,amount,method:String(b.method||""),reference:String(b.reference||""),
        cardMachineId:String(cardMachineId||""),cardInstallments:Number(isCard?cardInstallments:0),
        cardFeeRate:Number(isCard?cardFeeRate:0)
      });

      const result=await db.$transaction(async tx=>{
        const previous=await tx.accountSettlement.findUnique({where:{idempotencyKey}});
        if(previous){
          const same=previous.accountId===accountId
            && Math.abs(Number(previous.amount)-amount)<0.001
            && String(previous.method||"")===String(b.method||"")
            && String(previous.reference||"")===String(b.reference||"")
            && String(previous.cardMachineId||"")===String(cardMachineId||"")
            && Number(previous.cardInstallments||0)===Number(isCard?cardInstallments:0)
            && Math.abs(Number(previous.cardFeeRate||0)-Number(isCard?cardFeeRate:0))<0.001;
          if(!same) throw new SettlementIdempotencyConflictError("Esta chave de liquidação já foi usada com dados diferentes. Reenvie a operação com uma nova tentativa.");
          const account=await tx.account.findUnique({where:{id:accountId}});
          return {settlement:previous,account,payment:null,movement:null,alreadyProcessed:true};
        }
        const account=await tx.account.findUnique({where:{id:accountId}});
        if(!account) throw new Error("Conta não encontrada");
        const remaining=Math.max(0,Number(account.amount)-Number(account.paidAmount));
        if(amount>remaining+0.01) throw new Error("Valor superior ao saldo da conta");

        let payment:any=null;
        let movement:any=null;
        if(account.type==="RECEBER"&&account.saleId){
          const sale=await tx.sale.findUnique({where:{id:account.saleId}});
          if(!sale||sale.canceled) throw new Error("Venda vinculada não encontrada ou cancelada");

          const methodName=String(b.method||"").trim();
          const methodNames=[...new Set([methodName,methodName.toLowerCase(),methodName.toUpperCase()])].filter(Boolean);
          const method=b.methodId
            ? await tx.paymentMethod.findUnique({where:{id:String(b.methodId)}})
            : methodNames.length
              ? await tx.paymentMethod.findFirst({where:{active:true,name:{in:methodNames}}})
              : null;
          if(!method||!method.active) throw new Error("Meio de recebimento inválido para a parcela");

          const paid=await tx.payment.aggregate({where:{saleId:sale.id,reversedAt:null},_sum:{amount:true}});
          const saleRemaining=Number(sale.total)-Number(paid._sum.amount||0);
          if(amount>saleRemaining+0.01) throw new Error("Recebimento superior ao saldo financeiro da venda");

          payment=await tx.payment.create({
            data:{
              saleId:sale.id,
              methodId:method.id,
              amount,
              reference:b.reference||undefined
            }
          });

          if(method.isCash){
            const session=await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
            if(!session) throw new Error("Não há caixa aberto para receber esta parcela");
            movement=await tx.cashMovement.create({
              data:{
                organizationId:session.organizationId??null,
              sessionId:session.id,
                kind:"ENTRADA",
                amount,
                description:"Recebimento da parcela da venda #"+sale.number,
                referenceId:sale.id
              }
            });
          }

          const settlement=await tx.accountSettlement.create({
            data:{
              idempotencyKey,
              accountId,
              amount,
              method:method.name,
              methodId:method.id,
              cardMachineId:isCard?cardMachineId:undefined,
              cardInstallments:isCard?cardInstallments:undefined,
              cardFeeRate:isCard?cardFeeRate:undefined,
              cardFeeAmount:isCard?cardFeeAmount:undefined,
              cardNetAmount:isCard?cardNetAmount:undefined,
              reference:b.reference||undefined,
              notes:b.notes||undefined,
              payment:{connect:{id:payment.id}}
            }
          });

          // A quitação de parcela vinculada a uma venda também precisa alimentar a fila contábil.
          // O evento fica pendente e só será contabilizado após ativação explícita do mapeamento.
          await tx.accountingEvent.create({
            data:{
              eventType:"PAYMENT_RECEIVED",
              sourceType:"PAYMENT",
              sourceId:payment.id,
              idempotencyKey:"PAYMENT_RECEIVED:"+payment.id,
              payload:{
                amount,
                entryDate:new Date().toISOString(),
                description:"Recebimento de parcela da venda #"+sale.number,
                paymentMethodId:method.id,
                paymentMethodName:method.name,
                isCash:method.isCash,
                cardMachineId:isCard?cardMachineId:null,
                cardFeeAmount:isCard?cardFeeAmount:0,
                cardNetAmount:isCard?cardNetAmount:amount,
                reference:b.reference||null,
                accountId:account.id,
                settlementId:settlement.id,
                saleId:sale.id
              }
            }
          });
          const paidAmount=Number(account.paidAmount)+amount;
          const updated=await tx.account.update({where:{id:accountId},data:{paidAmount,status:paidAmount+0.001>=Number(account.amount)?"PAGO":"PARCIAL"}});
          return {settlement,account:updated,payment,movement};
        }

        const methodName=String(b.method||"").trim();
        const methodNames=[...new Set([methodName,methodName.toLowerCase(),methodName.toUpperCase()])].filter(Boolean);
        const method=b.methodId
          ? await tx.paymentMethod.findUnique({where:{id:String(b.methodId)}})
          : methodNames.length
            ? await tx.paymentMethod.findFirst({where:{active:true,name:{in:methodNames}}})
            : null;
        if(!method||!method.active) throw new Error("Selecione uma forma de pagamento cadastrada e ativa para quitar a conta.");
        const settlement=await tx.accountSettlement.create({
          data:{idempotencyKey,accountId,amount,method:method.name,methodId:method.id,cardMachineId:isCard?cardMachineId:undefined,cardInstallments:isCard?cardInstallments:undefined,cardFeeRate:isCard?cardFeeRate:undefined,cardFeeAmount:isCard?cardFeeAmount:undefined,cardNetAmount:isCard?cardNetAmount:undefined,reference:b.reference||undefined,notes:b.notes||undefined}
        });
        let cashMovement:any=null;
        if(method.isCash){
          const session=await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
          if(!session) throw new Error("Não há caixa aberto para registrar esta liquidação em dinheiro.");
          cashMovement=await tx.cashMovement.create({data:{
            organizationId:session.organizationId??null,
              sessionId:session.id,
            kind:account.type==="RECEBER"?"ENTRADA":"SAIDA",
            amount,
            description:(account.type==="RECEBER"?"Recebimento: ":"Pagamento: ")+account.description,
            referenceId:account.id
          }});
        }
        const paidAmount=Number(account.paidAmount)+amount;
        const updated=await tx.account.update({where:{id:accountId},data:{paidAmount,status:paidAmount+0.001>=Number(account.amount)?"PAGO":"PARCIAL"}});
        if(account.type==="PAGAR"){
          await tx.accountingEvent.create({data:{
            eventType:"SUPPLIER_PAYMENT_MADE",sourceType:"AccountSettlement",sourceId:settlement.id,
            idempotencyKey:"SUPPLIER_PAYMENT_SETTLEMENT:"+settlement.id,
            payload:{amount,entryDate:settlement.paidAt.toISOString(),description:"Pagamento: "+account.description,accountId:account.id,settlementId:settlement.id,supplierId:account.supplierId,classification:account.classification||"OUTRA_OBRIGACAO",paymentMethod:method.name,paymentMethodName:method.name,paymentMethodId:method.id,method:method.name,cardFeeAmount:cardFeeAmount||0,cardNetAmount:cardNetAmount??amount}
          }});
        }else{
          await tx.accountingEvent.create({data:{
            eventType:"PAYMENT_RECEIVED",sourceType:"AccountSettlement",sourceId:settlement.id,
            idempotencyKey:"PAYMENT_RECEIVED:SETTLEMENT:"+settlement.id,
            payload:{amount,entryDate:settlement.paidAt.toISOString(),description:"Recebimento: "+account.description,paymentMethod:method.name,paymentMethodName:method.name,paymentMethodId:method.id,isCash:method.isCash,cardFeeAmount:cardFeeAmount||0,cardNetAmount:cardNetAmount??amount,reference:b.reference||null,accountId:account.id,settlementId:settlement.id}
          }});
        }
        return {settlement,account:updated,payment:null,movement:cashMovement,alreadyProcessed:false};
      });
      return NextResponse.json(result);
    }
    if(b.action==="OPEN_CASH"){
      const existing=await db.cashSession.findFirst({where:{closedAt:null}});
      if(existing) return NextResponse.json(existing);
      const cash=await db.cashSession.create({data:{openingCash:Number(b.amount||0),notes:b.notes||undefined}});
      return NextResponse.json(cash,{status:201});
    }
    if(b.action==="CASH_MOVEMENT"){
      const session=await db.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
      if(!session) throw new Error("Não há caixa aberto");
      const amount=Number(b.amount);
      if(!Number.isFinite(amount)||amount<=0) throw new Error("Valor inválido");
      const movement=await db.cashMovement.create({data:{organizationId:session.organizationId??null,
              sessionId:session.id,kind:String(b.kind||"ENTRADA"),amount,description:String(b.description||"Lançamento financeiro"),referenceId:b.referenceId||undefined}});
      return NextResponse.json(movement,{status:201});
    }
    if(b.action==="CLOSE_CASH"){
      const session=await db.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"},include:{movements:true}});
      if(!session) throw new Error("Não há caixa aberto");
      const ins=session.movements.filter(m=>["ENTRADA","REFORCO"].includes(m.kind)).reduce((a,m)=>a+Number(m.amount),0);
      const outs=session.movements.filter(m=>["SAIDA","SANGRIA"].includes(m.kind)).reduce((a,m)=>a+Number(m.amount),0);
      const expected=Number(session.openingCash)+ins-outs;
      const closing=Number.isFinite(Number(b.amount))?Number(b.amount):expected;
      const updated=await db.cashSession.update({where:{id:session.id},data:{closedAt:new Date(),closingCash:closing,notes:b.notes||session.notes}});
      return NextResponse.json({session:updated,expected});
    }
    throw new Error("Ação financeira inválida");
  }catch(error){
    if(error instanceof SettlementIdempotencyConflictError) return NextResponse.json({error:error.message},{status:409});
    if(error instanceof Prisma.PrismaClientKnownRequestError && error.code==="P2002" && requestedIdempotencyKey){
      try{
        const existing=await db.accountSettlement.findUnique({where:{idempotencyKey:requestedIdempotencyKey}});
        if(existing){
          const existingFingerprint=JSON.stringify({
            accountId:existing.accountId,amount:Number(existing.amount),method:String(existing.method||""),
            reference:String(existing.reference||""),cardMachineId:String(existing.cardMachineId||""),
            cardInstallments:Number(existing.cardInstallments||0),cardFeeRate:Number(existing.cardFeeRate||0)
          });
          if(existingFingerprint===requestedSettlementFingerprint) return NextResponse.json({settlement:existing,alreadyProcessed:true});
          return NextResponse.json({error:"Chave de idempotência já utilizada com dados diferentes."},{status:409});
        }
      }catch(reconcileError){
        console.error(JSON.stringify({level:"error",event:"settlement_idempotency_reconciliation_failed",idempotencyKey:requestedIdempotencyKey,errorName:reconcileError instanceof Error?reconcileError.name:typeof reconcileError}));
      }
    }
    return apiError(error,"Operação financeira não realizada.");
  }
}