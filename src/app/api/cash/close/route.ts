import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRole, requirePermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";

export async function POST(req:Request){
  try{
    await requireRole(["ADMIN","GERENTE","FINANCEIRO"]);
    await requirePermission("financeiro");
    const b=await req.json().catch(()=>({}));
    if(b.closingCash===undefined||b.closingCash===null||String(b.closingCash).trim()==="") throw new Error("Informe o valor contado no fechamento do caixa");
    const countedCash=Number(b.closingCash);
    const closingReason=String(b.closingReason||"");
    const allowedReasons=new Set(["FIM_EXPEDIENTE","TROCA_OPERADOR","FECHAMENTO_PARCIAL","DIVERGENCIA","OUTRO"]);
    if(!Number.isFinite(countedCash)||countedCash<0) throw new Error("Informe um valor válido contado no fechamento");
    if(!allowedReasons.has(closingReason)) throw new Error("Selecione um motivo válido para o fechamento");
    if((closingReason==="DIVERGENCIA"||closingReason==="OUTRO")&&!String(b.notes||"").trim()) throw new Error("Justifique a divergência ou o motivo do fechamento");
    const closingReasonLabel=({FIM_EXPEDIENTE:"Fim do expediente",TROCA_OPERADOR:"Troca de operador",FECHAMENTO_PARCIAL:"Fechamento parcial",DIVERGENCIA:"Divergência de caixa",OUTRO:"Outro motivo"} as Record<string,string>)[closingReason];
    const result=await db.$transaction(async(tx)=>{
      const session=await tx.cashSession.findFirst({
        where:{closedAt:null},
        orderBy:{openedAt:"desc"},
        include:{movements:true}
      });
      if(!session) throw new Error("Não há caixa aberto");

      const entradas=session.movements
        .filter(m=>m.kind==="ENTRADA"||m.kind==="REFORCO")
        .reduce((s,m)=>s+Number(m.amount),0);
      const saidas=session.movements
        .filter(m=>m.kind==="SAIDA"||m.kind==="SANGRIA")
        .reduce((s,m)=>s+Number(m.amount),0);
      const expected=Number(session.openingCash)+entradas-saidas;

      const closed=await tx.cashSession.update({
        where:{id:session.id},
        data:{closedAt:new Date(),closingCash:countedCash,notes:[session.notes,"Fechamento: "+closingReasonLabel,String(b.notes||"").trim()].filter(Boolean).join(" — ")||undefined}
      });
      await writeAudit(tx,{action:"CLOSE",entity:"CashSession",entityId:session.id,metadata:{expected,countedCash,difference:countedCash-expected,closingReason,notes:String(b.notes||"").trim()||null}});
      return {session:closed,expected,difference:countedCash-expected};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return NextResponse.json(result);
  }catch(error){
    return apiError(error,"Não foi possível fechar o caixa.");
  }
}
