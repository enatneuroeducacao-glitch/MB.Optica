export const dynamic="force-dynamic";
export const revalidate=0;
import {NextResponse} from "next/server";
import {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {requireTenantRole} from "@/lib/tenant-auth";
import {isOwnerInstance} from "@/lib/subscription";
import {writeAudit} from "@/lib/audit";
import {apiError} from "@/lib/api-error";

const NUMERIC=["odSphere","odCylinder","odAxis","odAdd","odPrism","odDnp","odHeight","oeSphere","oeCylinder","oeAxis","oeAdd","oePrism","oeDnp","oeHeight"] as const;

class PrescriptionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrescriptionValidationError";
  }
}

function parseDecimal(value: unknown, field: string): Prisma.Decimal | undefined {
  if (value===undefined || value===null || value==="") return undefined;
  const raw=String(value).trim();
  if (!raw) return undefined;
  if (/^pl(?:ano)?$/i.test(raw)) return new Prisma.Decimal(0);
  const normalized=raw.replace(",",".");
  const number=Number(normalized);
  if (!Number.isFinite(number)) throw new PrescriptionValidationError("O campo "+field+" contém um valor inválido. Confira o número informado.");
  try {
    return new Prisma.Decimal(normalized);
  } catch {
    throw new PrescriptionValidationError("O campo "+field+" contém um valor inválido. Confira o número informado.");
  }
}

function customerScope(organizationId:string){
  return isOwnerInstance()
    ? {OR:[{organizationId},{organizationId:null}]}
    : {organizationId};
}

export async function GET(req:Request){
 try{
  const url=new URL(req.url);
  const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR"],url.searchParams.get("organizationId"));
  const customerId=url.searchParams.get("customerId")||undefined;
  const customers=await db.customer.findMany({
    where:{active:true,...(customerId?{id:customerId}:{}),...customerScope(tenant.organizationId)},
    select:{id:true,name:true,active:true,cpfCnpj:true}
  });
  const customerIds=customers.map(customer=>customer.id);
  if(!customerIds.length)return NextResponse.json([]);
  const prescriptions=await db.prescription.findMany({
    where:{customerId:{in:customerIds},...customerScope(tenant.organizationId)},
    orderBy:{date:"desc"},
    take:100
  });
  const customerById=new Map(customers.map(customer=>[customer.id,customer]));
  // Hydrate the customer by its scalar ID. This preserves legacy records whose
  // organizationId is NULL and avoids NULL = NULL composite-relation behavior.
  return NextResponse.json(prescriptions.map(prescription=>({
    ...prescription,
    customer:customerById.get(prescription.customerId)||null
  })));
 }catch(error){
  return apiError(error,"Não foi possível carregar as receitas.");
 }
}

export async function POST(req:Request){
 try{
  const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR"]);
  const b=await req.json();
  if(!b.customerId) throw new PrescriptionValidationError("Selecione um cliente antes de registrar a receita.");

  const customer=await db.customer.findFirst({
    where:{id:String(b.customerId),active:true,...customerScope(tenant.organizationId)}
  });
  if(!customer) throw new PrescriptionValidationError("O cliente selecionado não foi encontrado, está inativo ou não pertence à organização atual.");

  let validUntil:Date|undefined;
  if(b.validUntil){
    const raw=String(b.validUntil).trim();
    validUntil=new Date(raw+"T12:00:00");
    if(Number.isNaN(validUntil.getTime())) throw new PrescriptionValidationError("A data de validade informada não é válida. Confira o dia, mês e ano.");
    const today=new Date();
    today.setHours(0,0,0,0);
    const validityDay=new Date(validUntil);
    validityDay.setHours(0,0,0,0);
    if(validityDay < today) throw new PrescriptionValidationError("A validade informada ("+validityDay.toLocaleDateString("pt-BR")+") já venceu. Informe uma data de validade igual ou posterior a hoje ("+today.toLocaleDateString("pt-BR")+").");
  }

  const values:Record<string,Prisma.Decimal>={};
  for(const field of NUMERIC){
    const value=parseDecimal(b[field],field);
    if(value!==undefined) values[field]=value;
  }
  // DNP total is always derived from the two monocular measurements.
  if(values.odDnp!==undefined&&values.oeDnp!==undefined){
    values.pdTotal=values.odDnp.plus(values.oeDnp);
  }

  const data=await db.$transaction(async tx=>{
    const prescription=await tx.prescription.create({
      data:{
        organizationId:customer.organizationId??null,
        customerId:customer.id,
        ...(b.professional?{professional:String(b.professional).trim()}:{}),
        ...(validUntil?{validUntil}:{}),
        ...values,
        ...(b.odBase?{odBase:String(b.odBase).trim()}:{}),
        ...(b.oeBase?{oeBase:String(b.oeBase).trim()}:{}),
        ...(b.notes?{notes:String(b.notes).trim()}:{}),
        ...(b.originalText?{originalText:String(b.originalText).trim()}:{}),
      }
    });

    await writeAudit(tx,{
      action:"CREATE",
      entity:"Prescription",
      entityId:prescription.id,
      userId:tenant.userId,
      metadata:{customerId:customer.id},
      result:"SUCCESS"
    });

    return prescription;
  });

  return NextResponse.json(data,{status:201});
 }catch(error){
  if(error instanceof PrescriptionValidationError){
    return NextResponse.json({error:error.message,field:"validUntil"},{status:422});
  }
  console.error("[prescriptions] POST failed",error);
  return apiError(error,"Não foi possível registrar a receita.");
 }
}
