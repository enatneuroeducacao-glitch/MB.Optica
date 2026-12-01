import {enqueuePublishedProductStockSync} from "@/lib/site-stock-outbox";
import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";
import {writeAudit} from "@/lib/audit";

export async function POST(req:Request){
 try{
  const actor=await requireRoleAndPermission(["ADMIN","GERENTE","LABORATORIO"],"estoque");
  const b=await req.json();
  if(!b.productId)throw new Error("productId é obrigatório");
  const quantity=Number(b.quantity);
  if(!Number.isFinite(quantity)||quantity<=0)throw new Error("Quantidade inválida");

  const result=await db.$transaction(async tx=>{
   const product=await tx.product.findUnique({where:{id:String(b.productId)}});
   if(!product||!product.active)throw new Error("Produto não encontrado ou inativo");
   if(!product.stockControlled)throw new Error("Este produto não controla estoque e não pode ter saída.");

   const lots=await tx.stockLot.findMany({
    where:{productId:b.productId,archived:false,quantity:{gt:0}},
    orderBy:{receivedAt:"asc"}
   });

   let remaining=quantity;
   const consumed:{lotId:string,quantity:number}[]=[];

   for(const lot of lots){
    if(remaining<=0)break;
    const take=Math.min(Number(lot.quantity),remaining);
    const updated=await tx.stockLot.updateMany({
     where:{id:lot.id,quantity:{gte:take}},
     data:{quantity:{decrement:take}}
    });
    if(updated.count===1){
     consumed.push({lotId:lot.id,quantity:take});
     remaining-=take;
    }
   }

   if(remaining>0)throw new Error("Estoque insuficiente");

   const movement=await tx.stockMovement.create({
    data:{
     productId:b.productId,
     type:"SAIDA",
     quantity,
     reference:"MANUAL",
     notes:b.reason?String(b.reason).trim():"Saída de estoque",
     referenceId:b.referenceId||undefined
    }
   });

   for(const item of consumed){
    await tx.stockMovementLot.create({
     data:{movementId:movement.id,lotId:item.lotId,quantity:item.quantity}
    });
   }

   await writeAudit(tx,{
    action:"CREATE",
    entity:"StockMovement",
    entityId:movement.id,
    userId:actor.id,
    metadata:{type:"SAIDA",quantity,consumed}
   });
   const siteSync=await enqueuePublishedProductStockSync(tx,product.id);

   return {movement,consumed,siteSync};
  });

  return NextResponse.json(result);
 }catch(error){
  if(error instanceof Error && (error.message==="UNAUTHORIZED" || error.message==="FORBIDDEN")){
   return apiError(error,"Não foi possível registrar a saída.");
  }
  return NextResponse.json({error:error instanceof Error?error.message:"Não foi possível registrar a saída."},{status:400});
 }
}