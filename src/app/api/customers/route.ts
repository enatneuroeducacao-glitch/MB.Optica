export const dynamic="force-dynamic";
export const revalidate=0;
import {NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {requireTenantRole} from "@/lib/tenant-auth";
import {writeAudit} from "@/lib/audit";
import {apiError} from "@/lib/api-error";
import {isOwnerInstance} from "@/lib/subscription";

const optionalText=(max:number)=>z.preprocess((v)=>v===""?null:v,z.string().trim().max(max).nullable().optional());
const optionalEmail=z.preprocess((v)=>v===""?null:v,z.string().trim().email().max(160).nullable().optional());
const schema=z.object({
  name:z.string().trim().min(2).max(160),
  cpfCnpj:optionalText(30),
  phone:optionalText(30),
  whatsapp:optionalText(30),
  email:optionalEmail,
  birthDate:z.string().nullable().optional(),
  notes:z.string().max(1000).nullable().optional()
});

export async function GET(req:Request){
  try{
    const url=new URL(req.url);
    const includeArchived=url.searchParams.get("includeArchived")==="1";
    const q=(url.searchParams.get("q")||"").trim();
    const searchTerms=q.length>=2?[...new Set([q,q.toLowerCase(),q.toUpperCase()])]:[];
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR","FINANCEIRO","LABORATORIO"],url.searchParams.get("organizationId"));
    // Preserve access to pre-tenant customer records on the proprietary
    // single-organization installation. Other tenants never see unassigned rows.
    const legacyScope=isOwnerInstance()
      ? {OR:[{organizationId:tenant.organizationId},{organizationId:null}]}
      : {organizationId:tenant.organizationId};
    const addressScope=isOwnerInstance()
      ? {OR:[{organizationId:tenant.organizationId},{organizationId:null}]}
      : {organizationId:tenant.organizationId};
    const data=await db.customer.findMany({
      where:{
        AND:[
          legacyScope,
          includeArchived?{}:{active:true},
          ...(searchTerms.length?[{OR:searchTerms.flatMap(term=>[
            {name:{contains:term}},
            {cpfCnpj:{contains:term}}
          ])}]:[])
        ]
      },
      orderBy:{name:"asc"},
      take:q.length>=2?50:500,
      include:{addresses:{where:addressScope},_count:{select:{orders:true,sales:true,prescriptions:true,accounts:true}}}
    });
    return NextResponse.json(data);
  }catch(error){return apiError(error,"Não foi possível carregar os clientes.");}
}

export async function POST(req:Request){
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR"]);
    const b=schema.parse(await req.json());
    const data=await db.$transaction(async tx=>{
      const created=await tx.customer.create({
        data:{
          organizationId:tenant.organizationId,
          name:b.name,cpfCnpj:b.cpfCnpj||undefined,phone:b.phone||undefined,whatsapp:b.whatsapp||undefined,
          email:b.email||undefined,birthDate:b.birthDate?new Date(b.birthDate):undefined,notes:b.notes||undefined
        }
      });
      await writeAudit(tx,{action:"CREATE",entity:"Customer",entityId:created.id,userId:tenant.userId,metadata:{name:created.name,cpfCnpj:created.cpfCnpj}});
      return created;
    });
    return NextResponse.json(data,{status:201});
  }catch(error){
    if(error instanceof z.ZodError){const fields=Object.fromEntries(error.issues.map(issue=>[String(issue.path[0]??"form"),issue.message]));return NextResponse.json({error:"Corrija os campos destacados.",fields},{status:422});}
    return apiError(error,"Não foi possível criar o cliente.");
  }
}
