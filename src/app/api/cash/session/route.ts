import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRole, requirePermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";

export async function GET(){
  try{
    await requireRole(["ADMIN","GERENTE","FINANCEIRO"]);
    await requirePermission("financeiro");
  const session=await db.cashSession.findFirst({
    where:{closedAt:null},
    orderBy:{openedAt:"desc"},
    include:{movements:{orderBy:{createdAt:"asc"}}}
  });
  if(!session) return NextResponse.json(null);
  const settings=await db.storeSettings.findFirst({where:{active:true},select:{shiftEndTime:true,timezone:true}});
  const timezone=settings?.timezone||"America/Sao_Paulo";
  const closingTime=settings?.shiftEndTime||"18:00";
  const [closingHour,closingMinute]=closingTime.split(":").map(Number);
  const now=new Date();
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const part=(key:string)=>parts.find(p=>p.type===key)?.value||"00";
  const localHour=Number(part("hour"));
  const localMinute=Number(part("minute"));
  const today=part("year")+"-"+part("month")+"-"+part("day");
  const openedDay=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(session.openedAt);
  const closingPending=(localHour*60+localMinute)>=((closingHour||0)*60+(closingMinute||0)) && openedDay<=today;
  const pendingSinceMinutes=closingPending?Math.max(0,localHour*60+localMinute-((closingHour||0)*60+(closingMinute||0))):0;
  return NextResponse.json({...session,closingPending,pendingSinceMinutes,closingTime,businessDate:today});
  }catch(error){
    return apiError(error,"Não foi possível consultar a sessão de caixa.");
  }
}

export async function POST(req:Request){
  try{
    await requireRole(["ADMIN","GERENTE","FINANCEIRO"]);
    await requirePermission("financeiro");
    const b=await req.json();
    if(b.openingCash===undefined||b.openingCash===null||String(b.openingCash).trim()==="") throw new Error("Informe o valor inicial contado para abrir o caixa");
    const openingCash=Number(b.openingCash);
    const openingReason=String(b.openingReason||"");
    const allowedReasons=new Set(["INICIO_EXPEDIENTE","REABERTURA","TROCA_OPERADOR","OUTRO"]);
    if(!Number.isFinite(openingCash)||openingCash<0) throw new Error("Valor de abertura inválido");
    if(!allowedReasons.has(openingReason)) throw new Error("Selecione um motivo válido para a abertura");
    if(openingReason==="OUTRO"&&!String(b.notes||"").trim()) throw new Error("Descreva o motivo da abertura");
    const openingReasonLabel=({INICIO_EXPEDIENTE:"Início do expediente",REABERTURA:"Reabertura após intervalo",TROCA_OPERADOR:"Troca de operador",OUTRO:"Outro motivo"} as Record<string,string>)[openingReason];
    const sessionNotes=["Abertura: "+openingReasonLabel,String(b.notes||"").trim()].filter(Boolean).join(" — ");

    const session=await db.$transaction(async(tx)=>{
      const open=await tx.cashSession.findFirst({where:{closedAt:null}});
      if(open) throw new Error("Já existe um caixa aberto");
      const session=await tx.cashSession.create({
        data:{openingCash,notes:sessionNotes||undefined}
      });
      await writeAudit(tx,{action:"OPEN",entity:"CashSession",entityId:session.id,metadata:{openingCash,openingReason,notes:String(b.notes||"").trim()||null}});
      return session;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return NextResponse.json(session,{status:201});
  }catch(error){
    return apiError(error,"Não foi possível abrir o caixa.");
  }
}
