import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRole, requirePermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";

export async function GET(){
  try{
    await requireRole(["ADMIN","GERENTE","LABORATORIO"]);
    await requirePermission("estoque");
  const products=await db.product.findMany({
    where:{active:true},
    include:{lots:{where:{archived:false}}},
    orderBy:{description:"asc"}
  });

  const result=products.map(product=>{
    const stock=product.lots.reduce((sum,lot)=>sum+Number(lot.quantity),0);
    const minimumStock=Number(product.minimumStock);
    return {id:product.id,code:product.code,barcode:product.barcode,description:product.description,unit:product.unit,cost:Number(product.cost),minimumStock,stockControlled:product.stockControlled,stock,critical:product.stockControlled&&stock<=minimumStock};
  });

    return NextResponse.json(result);
  }catch(error){
    return apiError(error,"Não foi possível carregar o estoque.");
  }
}