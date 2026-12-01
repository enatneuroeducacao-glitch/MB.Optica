import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {requireRoleAndPermission} from "@/lib/auth";
import {apiError} from "@/lib/api-error";

export async function GET(){
 try{
  await requireRoleAndPermission(["ADMIN","GERENTE","VENDEDOR","LABORATORIO"],"estoque");
  const movements=await db.stockMovement.findMany({
   include:{product:true,lotLinks:{include:{lot:true}}},
   orderBy:{createdAt:"desc"},
   take:100
  });
  return NextResponse.json(movements);
 }catch(error){
  if(error instanceof Error && (error.message==="UNAUTHORIZED" || error.message==="FORBIDDEN")) return apiError(error,"Não foi possível carregar as movimentações.");
  return NextResponse.json({error:error instanceof Error?error.message:"Não foi possível carregar as movimentações."},{status:400});
 }
}
