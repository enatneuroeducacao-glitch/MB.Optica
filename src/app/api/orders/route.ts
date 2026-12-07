import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {writeAudit} from "@/lib/audit";
import {requireTenantRole} from "@/lib/tenant-auth";
import {hasPermission} from "@/lib/permissions";
import {isOwnerInstance} from "@/lib/subscription";
import {apiError} from "@/lib/api-error";

function orderScope(organizationId:string){
  return isOwnerInstance()
    ? {OR:[{organizationId},{organizationId:null}]}
    : {organizationId};
}

export async function GET(){
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR","LABORATORIO"]);
    if(!hasPermission(tenant.organizationRole,tenant.permissions,"pedidos")) throw new Error("FORBIDDEN");
    const data=await db.opticalOrder.findMany({
      where:orderScope(tenant.organizationId),
      include:{
        customer:true,
        prescription:true,
        items:true,
        events:{orderBy:{createdAt:"asc"}}
      },
      orderBy:{createdAt:"desc"},
      take:100
    });
    return NextResponse.json(data);
  }catch(error){
    return apiError(error,"Não foi possível carregar os pedidos ópticos.");
  }
}

export async function POST(req:Request){
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR","LABORATORIO"]);
    if(!hasPermission(tenant.organizationRole,tenant.permissions,"pedidos")) throw new Error("FORBIDDEN");
    const b=await req.json();
    if(!b.customerId) throw new Error("customerId é obrigatório");

    const customer=await db.customer.findFirst({where:{id:String(b.customerId),active:true,...orderScope(tenant.organizationId)} });
    if(!customer) throw new Error("Cliente não encontrado ou inativo");
    if(b.prescriptionId){
      const prescription=await db.prescription.findFirst({where:{id:String(b.prescriptionId),customerId:customer.id,...orderScope(tenant.organizationId)}});
      if(!prescription) throw new Error("Receita não pertence ao cliente ou à organização ativa");
    }
    if(b.sellerId){
      const seller=await db.user.findUnique({where:{id:String(b.sellerId),active:true}});
      const membership=await db.organizationMembership.findUnique({where:{organizationId_userId:{organizationId:tenant.organizationId,userId:String(b.sellerId)}},select:{active:true}});
      if(!seller||!membership?.active) throw new Error("Vendedor não encontrado ou sem vínculo ativo com a organização");
    }

    const initialStatus=String(b.status||"ORCAMENTO");
    if(!["ORCAMENTO","PEDIDO"].includes(initialStatus)) throw new Error("Status inicial inválido para criação do pedido");
    if(initialStatus==="PEDIDO"&&!String(b.laboratory||"").trim()) throw new Error("Informe o laboratório para criar o pedido diretamente como PEDIDO");

    const items=Array.isArray(b.items)?b.items:[];
    if(!items.length) throw new Error("O pedido precisa ter pelo menos um item");
    const normalizedItems=items.map((item:any)=>{
      const quantity=Number(item.quantity??1);
      const unitPrice=Number(item.unitPrice??0);
      if(!Number.isFinite(quantity)||quantity<=0) throw new Error("Quantidade de item inválida");
      if(!Number.isFinite(unitPrice)||unitPrice<0) throw new Error("Preço de item inválido");
      return {organizationId:customer.organizationId??null,productId:item.productId?String(item.productId):undefined,description:String(item.description||"Item óptico").trim(),kind:String(item.kind||"OUTRO").trim(),eye:item.eye?String(item.eye).trim():undefined,quantity,unitPrice};
    });
    const subtotal=normalizedItems.reduce((sum:number,item:{quantity:number;unitPrice:number})=>sum+item.quantity*item.unitPrice,0);
    const discount=Number(b.discount??0);
    if(!Number.isFinite(discount)||discount<0) throw new Error("Desconto inválido");
    if(discount>subtotal) throw new Error("O desconto não pode ser maior que o subtotal");
    const total=Math.max(0,subtotal-discount);
    if(b.total!==undefined&&(!Number.isFinite(Number(b.total))||Number(b.total)<0)) throw new Error("Total inválido");

    const order=await db.$transaction(async(tx)=>{
      const lastOrder=await tx.opticalOrder.aggregate({_max:{number:true}});
      const created=await tx.opticalOrder.create({
        data:{number:(lastOrder._max.number??0)+1,
          organizationId:customer.organizationId??null,
          customerId:customer.id,
          prescriptionId:b.prescriptionId?String(b.prescriptionId):undefined,
          sellerId:b.sellerId?String(b.sellerId):undefined,
          dueDate:b.dueDate?new Date(b.dueDate):undefined,
          laboratory:b.laboratory?String(b.laboratory).trim():undefined,
          notes:b.notes?String(b.notes).trim():undefined,
          status:initialStatus as any,
          total,
          discount,
          items:{create:normalizedItems},
          events:{create:{status:initialStatus as any,message:initialStatus==="PEDIDO"?"Pedido óptico criado pelo Atendimento":"Pedido óptico criado"}}
        },
        include:{items:true,events:true}
      });
      await writeAudit(tx,{action:"CREATE",entity:"OpticalOrder",entityId:created.id,userId:tenant.userId,request:req,metadata:{customerId:created.customerId,total:created.total.toString(),items:created.items.length}});
      return created;
    });
    return NextResponse.json(order,{status:201});
  }catch(error){
    if(error instanceof Error && (error.message==="UNAUTHORIZED" || error.message==="FORBIDDEN")){
      return apiError(error,"Não foi possível criar o pedido óptico.");
    }
    return NextResponse.json({error:"Não foi possível criar o pedido óptico."},{status:400});
  }
}