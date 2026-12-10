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
    const rows=await db.opticalOrder.findMany({
      where:orderScope(tenant.organizationId),
      orderBy:{createdAt:"desc"},
      take:100
    });
    const orderIds=rows.map((order:any)=>order.id);
    const customerIds=Array.from(new Set<string>(rows.map((order:any)=>order.customerId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const prescriptionIds=Array.from(new Set<string>(rows.map((order:any)=>order.prescriptionId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const [customers,prescriptions,items,events]=await Promise.all([
      customerIds.length?db.customer.findMany({where:{id:{in:customerIds}}}):Promise.resolve([]),
      prescriptionIds.length?db.prescription.findMany({where:{id:{in:prescriptionIds}}}):Promise.resolve([]),
      orderIds.length?db.opticalOrderItem.findMany({where:{orderId:{in:orderIds}},orderBy:{id:"asc"}}):Promise.resolve([]),
      orderIds.length?db.orderEvent.findMany({where:{orderId:{in:orderIds}},orderBy:{createdAt:"asc"}}):Promise.resolve([])
    ]);
    const customerById=new Map(customers.map((customer:any)=>[customer.id,customer]));
    const prescriptionById=new Map(prescriptions.map((prescription:any)=>[prescription.id,prescription]));
    const itemsByOrder=new Map<string,any[]>();
    for(const item of items){
      const list=itemsByOrder.get(item.orderId)||[];
      list.push(item);
      itemsByOrder.set(item.orderId,list);
    }
    const eventsByOrder=new Map<string,any[]>();
    for(const event of events){
      const list=eventsByOrder.get(event.orderId)||[];
      list.push(event);
      eventsByOrder.set(event.orderId,list);
    }
    const data=rows.map((order:any)=>({
      ...order,
      customer:customerById.get(order.customerId)||null,
      prescription:order.prescriptionId?prescriptionById.get(order.prescriptionId)||null:null,
      items:itemsByOrder.get(order.id)||[],
      events:eventsByOrder.get(order.id)||[]
    }));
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
      return {productId:item.productId?String(item.productId):undefined,description:String(item.description||"Item óptico").trim(),kind:String(item.kind||"OUTRO").trim(),eye:item.eye?String(item.eye).trim():undefined,quantity,unitPrice};
    });
    const productIds=Array.from(new Set<string>(normalizedItems.reduce((ids:string[],item:any):string[]=>{if(typeof item.productId==="string"&&item.productId.length>0) ids.push(item.productId);return ids;},[] as string[])));
    if(productIds.length){
      const allowedProducts=await db.product.findMany({
        where:{id:{in:productIds},active:true,...(isOwnerInstance()?{OR:[{organizationId:tenant.organizationId},{organizationId:null}]}:{organizationId:tenant.organizationId})},
        select:{id:true}
      });
      if(allowedProducts.length!==productIds.length) throw new Error("Um ou mais produtos selecionados estão inativos ou não pertencem à organização ativa");
    }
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
    const validationMessages=new Set([
      "customerId é obrigatório",
      "Cliente não encontrado ou inativo",
      "Receita não pertence ao cliente ou à organização ativa",
      "Vendedor não encontrado ou sem vínculo ativo com a organização",
      "Status inicial inválido para criação do pedido",
      "Informe o laboratório para criar o pedido diretamente como PEDIDO",
      "O pedido precisa ter pelo menos um item",
      "Quantidade de item inválida",
      "Preço de item inválido",
      "Desconto inválido",
      "O desconto não pode ser maior que o subtotal",
      "Total inválido",
      "Um ou mais produtos selecionados estão inativos ou não pertencem à organização ativa"
    ]);
    if(error instanceof Error && validationMessages.has(error.message)){
      return NextResponse.json({error:"Não foi possível criar o pedido óptico.",detail:error.message},{status:400});
    }
    return apiError(error,"Não foi possível criar o pedido óptico.");
  }
}