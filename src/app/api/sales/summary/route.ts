import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireTenantRole} from "@/lib/tenant-auth";
import {hasPermission} from "@/lib/permissions";
import {isOwnerInstance} from "@/lib/subscription";
import {startOfBusinessMonth,startOfPreviousBusinessMonth,businessMonthKey} from "@/lib/business-time";
import {apiError} from "@/lib/api-error";

const operationalStart=new Date(Date.UTC(2026,9,17,3));
const metric=(aggregate:any)=>{
  const count=Number(aggregate?._count?._all||0);
  const revenue=Number(aggregate?._sum?.total||0);
  return {count,revenue,ticket:count?revenue/count:0};
};

export async function GET(){
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR","FINANCEIRO"]);
    if(!hasPermission(tenant.organizationRole,tenant.permissions,"vendas")) throw new Error("FORBIDDEN");
    const now=new Date();
    const monthStart=startOfBusinessMonth(now);
    const nextMonthStart=new Date(Date.UTC(monthStart.getUTCFullYear(),monthStart.getUTCMonth()+1,1,3));
    const previousMonthStart=startOfPreviousBusinessMonth(now);
    const currentStart=monthStart<operationalStart&&nextMonthStart>operationalStart?operationalStart:monthStart;
    const previousStart=previousMonthStart<operationalStart&&monthStart>operationalStart?operationalStart:previousMonthStart;
    const tenantFilter=isOwnerInstance()
      ? {OR:[{organizationId:tenant.organizationId},{organizationId:null}]}
      : {organizationId:tenant.organizationId};
    const [current,previous]=await Promise.all([
      db.sale.aggregate({where:{...tenantFilter,canceled:false,createdAt:{gte:currentStart,lt:nextMonthStart}},_count:{_all:true},_sum:{total:true}}),
      db.sale.aggregate({where:{...tenantFilter,canceled:false,createdAt:{gte:previousStart,lt:monthStart}},_count:{_all:true},_sum:{total:true}})
    ]);
    return NextResponse.json({
      month:businessMonthKey(now),
      previousMonth:businessMonthKey(new Date(previousMonthStart.getTime()+3*60*60*1000)),
      current:metric(current),
      previous:metric(previous)
    });
  }catch(error){
    return apiError(error,"Não foi possível calcular os indicadores de vendas.");
  }
}
