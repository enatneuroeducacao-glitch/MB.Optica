import {enqueuePublishedProductStockSync} from "@/lib/site-stock-outbox";
import {NextResponse} from "next/server";
import {db} from "@/lib/db";
import {Prisma} from "@prisma/client";
import {writeAudit} from "@/lib/audit";
import {requireTenantRole} from "@/lib/tenant-auth";
import {hasPermission} from "@/lib/permissions";
import {isOwnerInstance} from "@/lib/subscription";
import {enqueueAccountingEvent} from "@/lib/accounting-events";
import {apiError} from "@/lib/api-error";

export async function POST(req:Request){
  let idempotencyKey: string | null = null;
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR"]);
    if(!hasPermission(tenant.organizationRole,tenant.permissions,"vendas")) throw new Error("FORBIDDEN");
    const actor={id:tenant.userId,role:tenant.organizationRole};
    const b=await req.json();
    const rawIdempotencyKey = req.headers.get("Idempotency-Key") || b.idempotencyKey;
    idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim().length >= 16 && rawIdempotencyKey.trim().length <= 128 ? rawIdempotencyKey.trim() : null;
    if (rawIdempotencyKey && !idempotencyKey) throw new Error("Chave de requisição inválida.");
    if (idempotencyKey) {
      const previous = await db.sale.findUnique({ where: { idempotencyKey }, include: { items: true, accounts: true, payments: true } });
      if (previous) return NextResponse.json({ ...previous, replayed: true }, { status: 200 });
    }
    if(!b.customerId) throw new Error("customerId é obrigatório");
    if(!b.sellerId) throw new Error("sellerId é obrigatório");
    if (actor.role === "VENDEDOR" && String(b.sellerId) !== actor.id) throw new Error("Vendedor não pode registrar venda em nome de outro usuário.");
    if(!Array.isArray(b.items)||b.items.length===0){
      if(String(b.saleType||"BALCAO")!=="PEDIDO_OPTICO") throw new Error("A venda precisa ter itens");
    }
    const saleTypes=["BALCAO","PEDIDO_OPTICO","ENCOMENDA","SERVICO","PRODUTOS","ARMACAO_ADAPTACAO"];
    const saleType=String(b.saleType||"BALCAO");
    if(!saleTypes.includes(saleType)) throw new Error("Tipo de venda inválido");
    if(saleType==="PEDIDO_OPTICO"&&!b.orderId) throw new Error("Selecione o pedido óptico para este tipo de venda");
    if(saleType!=="PEDIDO_OPTICO"&&b.orderId) throw new Error("Pedido óptico só pode ser usado em venda vinculada a pedido óptico");
    if(saleType==="ARMACAO_ADAPTACAO"){
      const service=b.frameAdaptation;
      if(!service||!String(service.newFrameDescription||"").trim()) throw new Error("Informe a armação nova na ordem de serviço.");
      if(!["CLIENTE","LOJA"].includes(String(service.lensSource||"CLIENTE"))) throw new Error("Origem das lentes inválida.");
      if(!["COM_RECEITA","SEM_RECEITA","DADOS_CLIENTE"].includes(String(service.prescriptionStatus||"SEM_RECEITA"))) throw new Error("Situação da receita inválida.");
      if(!["MONTAGEM_ADAPTACAO","MONTAGEM","ADAPTACAO"].includes(String(service.serviceType||"MONTAGEM_ADAPTACAO"))) throw new Error("Serviço de montagem inválido.");
      if(service.prescriptionId){
        const prescription=await db.prescription.findUnique({where:{id:String(service.prescriptionId)}});
        if(!prescription||prescription.customerId!==String(b.customerId)) throw new Error("A receita informada não pertence ao cliente.");
      }
    }

    const discount=Number(b.discount||0);
    const surcharge=Number(b.surcharge||0);
    if(!Number.isFinite(discount)||discount<0||!Number.isFinite(surcharge)||surcharge<0) throw new Error("Desconto ou acréscimo inválido");

    const result=await db.$transaction(async(tx)=>{
      const customer=await tx.customer.findUnique({where:{id:b.customerId}});
      if(!customer||!customer.active) throw new Error("Cliente não encontrado ou inativo");
      if(customer.organizationId!==tenant.organizationId&&!(isOwnerInstance()&&customer.organizationId===null)){
        throw new Error("Cliente não pertence à organização ativa.");
      }

      const seller=await tx.user.findUnique({where:{id:b.sellerId}});
      if(!seller||!seller.active) throw new Error("Vendedor não encontrado ou inativo");
      const sellerMembership=await tx.organizationMembership.findUnique({
        where:{organizationId_userId:{organizationId:tenant.organizationId,userId:seller.id}},
        select:{active:true,role:true}
      });
      if(!sellerMembership?.active) throw new Error("Vendedor não possui vínculo ativo com a organização.");

      let linkedOrder:any=null;
      let linkedOrderItems:any[]=[];
      if(b.orderId){
        // Load the order without Prisma's composite relation include. Legacy
        // orders may have organizationId = NULL, so (orderId, organizationId)
        // cannot reliably hydrate child rows through the generated relation.
        linkedOrder=await tx.opticalOrder.findUnique({where:{id:String(b.orderId)}});
        if(!linkedOrder) throw new Error("Pedido óptico não encontrado");
        if(linkedOrder.customerId!==customer.id) throw new Error("Pedido óptico não pertence ao cliente");
        // The owner installation may contain two valid legacy shapes:
        // (1) order.organizationId NULL after the customer was migrated to the
        // active organization, and (2) both order and customer still NULL.
        // The customer guard above already restricts NULL customers to the
        // owner installation, so this exception cannot cross tenant boundaries.
        const legacyOrderForOwner = isOwnerInstance()
          && linkedOrder.organizationId===null
          && (customer.organizationId===tenant.organizationId || customer.organizationId===null);
        if(linkedOrder.organizationId!==customer.organizationId && !legacyOrderForOwner){
          throw new Error("O pedido óptico está vinculado a uma organização diferente da ficha do cliente. Atualize o pedido antes de finalizar a venda.");
        }
        if(linkedOrder.organizationId!==tenant.organizationId && !legacyOrderForOwner){
          throw new Error("Pedido óptico não pertence à organização ativa.");
        }
        if(["CANCELADO","DEVOLVIDO"].includes(linkedOrder.status)) throw new Error("Pedido óptico não pode gerar venda");
        // Query children by persisted scalar keys, including NULL organization
        // for legacy records. This preserves the real order lines.
        linkedOrderItems=await tx.opticalOrderItem.findMany({
          where:{orderId:linkedOrder.id,organizationId:linkedOrder.organizationId},
          orderBy:{id:"asc"}
        });
        const existingSale=await tx.sale.findUnique({where:{orderId:linkedOrder.id}});
        if(existingSale) throw new Error("Pedido óptico já possui uma venda");
      }

      let subtotal=0;
      const items:any[]=[];
      // For an optical-order sale, the order is the authoritative source of its
      // line items. Do not rely on a potentially stale or incomplete browser payload.
      const saleItemsInput=saleType==="PEDIDO_OPTICO"&&linkedOrder
        ? linkedOrderItems.map((item:any)=>({
            productId:item.productId||undefined,
            description:item.description,
            quantity:item.quantity,
            unitPrice:item.unitPrice,
            discount:0
          }))
        : b.items;
      if(!Array.isArray(saleItemsInput)||saleItemsInput.length===0){
        throw new Error("O pedido óptico selecionado não possui itens para importar. Confira os itens do pedido antes de finalizar a venda.");
      }
      for(const item of saleItemsInput){
        const quantity=Number(item.quantity);
        const unitPrice=Number(item.unitPrice);
        const itemDiscount=Number(item.discount||0);
        if(!Number.isFinite(quantity)||quantity<=0) throw new Error("Quantidade de item inválida");
        if(!Number.isFinite(unitPrice)||unitPrice<0) throw new Error("Preço de item inválido");
        if(!Number.isFinite(itemDiscount)||itemDiscount<0) throw new Error("Desconto de item inválido");
        const lineTotal=Math.max(0,quantity*unitPrice-itemDiscount);

        let unitCost=Number(item.unitCost||0);
        if(item.productId){
          const product=await tx.product.findUnique({where:{id:String(item.productId)}});
          const productBelongsToTenant=product?.organizationId===tenant.organizationId;
          const legacyProductAllowed=isOwnerInstance()&&product?.organizationId===null;
          if(!product||!product.active||(!productBelongsToTenant&&!legacyProductAllowed)){
            throw new Error("Produto inválido para esta venda: não encontrado, inativo ou pertencente a outra organização.");
          }
          if(!item.description) item.description=product.description;
          if(!Number.isFinite(unitCost)||unitCost<0) unitCost=Number(product.cost);
        }

        subtotal+=lineTotal;
        items.push({
          productId:item.productId||undefined,
          description:String(item.description||"Item"),
          quantity,
          unitPrice,
          unitCost,
          discount:itemDiscount,
          total:lineTotal
        });
      }

      const total=Math.max(0,subtotal-discount+surcharge);
      const installments=Math.max(0,Math.floor(Number(b.installments||0)));
      const entryAmount=Math.max(0,Math.min(total,Number(b.entryAmount||0)));
      const paymentMethodId=b.paymentMethodId?String(b.paymentMethodId):null;
      const paymentCondition=String(b.paymentCondition||"");
      const immediatePayment=["AVISTA","PIX","CARTAO"].includes(paymentCondition);
      const cardMachineId=b.cardMachineId?String(b.cardMachineId):null;
      const cardInstallments=b.cardInstallments===undefined||b.cardInstallments===null||b.cardInstallments===""?null:Math.floor(Number(b.cardInstallments));
      const cardFeeRate=b.cardFeeRate===undefined||b.cardFeeRate===null||b.cardFeeRate===""?null:Number(b.cardFeeRate);
      if(immediatePayment&&!paymentMethodId) throw new Error("Selecione o meio de recebimento. Para receber depois, use Misto ou Crediário/Carnê.");
      if(paymentCondition==="CARTAO"){
        if(!cardMachineId) throw new Error("Selecione a maquininha utilizada.");
        if(!Number.isInteger(cardInstallments)||Number(cardInstallments)<1||Number(cardInstallments)>24) throw new Error("Informe um número válido de parcelas do cartão.");
        if(cardFeeRate===null||!Number.isFinite(cardFeeRate)||cardFeeRate<0||cardFeeRate>100) throw new Error("Informe uma taxa válida para a maquininha.");
      }else if(cardMachineId||cardInstallments!==null||cardFeeRate!==null){
        throw new Error("Dados de maquininha só podem ser informados em venda no cartão de crédito.");
      }
      const mixedPayments=Array.isArray(b.payments)?b.payments:[];
      const mixedPaid=mixedPayments.reduce((sum:any,p:any)=>sum+Math.max(0,Number(p.amount||0)),0);
      const receivableAmount=Math.max(0,Math.min(total,Number(b.receivable?.amount||0)));
      if(installments>0&&!paymentMethodId&&entryAmount>0) throw new Error("Selecione o meio de pagamento da entrada");
      if(installments>0&&installments>60) throw new Error("Parcelamento limitado a 60 parcelas");
      if(String(b.paymentCondition||"") === "MISTO"){
        if(!mixedPayments.length && receivableAmount<=0) throw new Error("Informe pelo menos um pagamento ou saldo a receber");
        if(Math.abs((mixedPaid+receivableAmount)-total)>0.01) throw new Error("A composição dos pagamentos deve fechar exatamente o total da venda");
        if(receivableAmount>0){
          const due=new Date(String(b.receivable?.dueDate||""));
          if(Number.isNaN(due.getTime())) throw new Error("Informe a data do saldo a receber");
        }
      }

      const sale=await tx.sale.create({
        data:{idempotencyKey: idempotencyKey ?? undefined,
          // Legacy customers remain unassigned until an approved data backfill;
          // new tenant customers always carry their organization's id.
          // Keep the sale on the same legacy tenant key as its linked order.
          // For a legacy NULL-tenant order this is allowed only for the owner instance.
          organizationId:linkedOrder ? linkedOrder.organizationId : customer.organizationId,
          customerId:customer.id,
          sellerId:seller.id,
          saleType,
          orderId:linkedOrder?.id,
          subtotal,
          discount,
          surcharge,
          total,
          notes:b.notes||undefined,
          paymentCondition:b.paymentCondition||undefined,
          installments:installments||undefined,
          pixPayload:b.pixPayload||undefined,
          items:{create:items}
        },
        include:{items:true}
      });

      if(saleType==="ARMACAO_ADAPTACAO"){
        const service=b.frameAdaptation;
        // The database sequence is concurrency-safe; never derive this number
        // from MAX(number) inside an application transaction.
        await tx.frameAdaptationOrder.create({data:{
          saleId:sale.id,
          customerId:customer.id,
          prescriptionId:service.prescriptionId?String(service.prescriptionId):undefined,
          laboratory:String(service.laboratory||"").trim()||undefined,
          oldFrameDescription:String(service.oldFrameDescription||"").trim()||undefined,
          newFrameDescription:String(service.newFrameDescription).trim(),
          lensSource:String(service.lensSource||"CLIENTE"),
          prescriptionStatus:String(service.prescriptionStatus||"SEM_RECEITA"),
          lensType:String(service.lensType||"").trim()||undefined,
          lensDegreeInfo:String(service.lensDegreeInfo||"").trim()||undefined,
          serviceType:String(service.serviceType||"MONTAGEM_ADAPTACAO"),
          frameCondition:String(service.frameCondition||"").trim()||undefined,
          preexistingDamage:String(service.preexistingDamage||"").trim()||undefined,
          inspectionNotes:String(service.inspectionNotes||"").trim()||undefined,
          photoReferences:String(service.photoReferences||"").trim()||undefined,
          customerAcknowledged:service.customerAcknowledged===true,
          createdByUserId:seller.id
        }});
      }

      await enqueueAccountingEvent(tx, {
        eventType: "SALE_RECOGNIZED",
        sourceType: "Sale",
        sourceId: sale.id,
        idempotencyKey: "SALE_RECOGNIZED:" + sale.id,
        payload: { amount: total, entryDate: sale.createdAt.toISOString(), description: "Reconhecimento da venda #" + sale.number },
      });

      // Venda à vista, PIX e cartão: o recebimento nasce na mesma transação da venda.
      // Assim não existe venda confirmada sem o respectivo lançamento financeiro.
      const createdPayments:any[]=[];
      if(immediatePayment){
        const method=await tx.paymentMethod.findUnique({where:{id:paymentMethodId!}});
        if(!method||!method.active) throw new Error("Meio de recebimento inválido ou inativo.");
        const isCredit=method.name.toLocaleLowerCase("pt-BR").includes("cartão de crédito")||method.name.toLocaleLowerCase("pt-BR").includes("cartao de credito");
        if(paymentCondition==="CARTAO"&&!isCredit) throw new Error("Selecione o meio Cartão de crédito para esta condição.");
        if(paymentCondition!=="CARTAO"&&isCredit) throw new Error("Use a condição Cartão de crédito para registrar a maquininha e suas taxas.");
        let cardMachine:any=null;
        if(paymentCondition==="CARTAO"){
          cardMachine=await tx.cardMachine.findUnique({where:{id:cardMachineId!}});
          if(!cardMachine||!cardMachine.active) throw new Error("Maquininha não encontrada ou inativa.");
        }
        const session=method.isCash
          ? await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}})
          : null;
        if(method.isCash&&!session) throw new Error("Não há caixa aberto para registrar este recebimento.");
        const cardFeeAmount=paymentCondition==="CARTAO"?Number((total*Number(cardFeeRate)/100).toFixed(2)):null;
        const cardNetAmount=cardFeeAmount===null?null:Number((total-cardFeeAmount).toFixed(2));
        const payment=await tx.payment.create({data:{
          saleId:sale.id,
          methodId:method.id,
          amount:total,
          reference:b.paymentReference?String(b.paymentReference):undefined,
          cardMachineId:cardMachine?.id,
          cardInstallments:paymentCondition==="CARTAO"?cardInstallments!:undefined,
          cardFeeRate:paymentCondition==="CARTAO"?cardFeeRate!:undefined,
          cardFeeAmount:cardFeeAmount??undefined,
          cardNetAmount:cardNetAmount??undefined
        }});
        createdPayments.push(payment);
        await enqueueAccountingEvent(tx,{
          eventType:"PAYMENT_RECEIVED",
          sourceType:"Payment",
          sourceId:payment.id,
          idempotencyKey:"PAYMENT_RECEIVED:"+payment.id,
          payload:{
            amount:total,
            entryDate:payment.paidAt.toISOString(),
            description:"Recebimento da venda #"+sale.number,
            paymentMethodId:method.id,
            paymentMethodName:method.name,
            isCash:method.isCash,
            cardMachineId:cardMachine?.id??null,
            cardFeeAmount:cardFeeAmount??0,
            cardNetAmount:cardNetAmount??total,
            reference:payment.reference??null
          }
        });
        if(method.isCash&&session){
          await tx.cashMovement.create({data:{
            organizationId:session.organizationId??null,
              sessionId:session.id,
            kind:"ENTRADA",
            amount:total,
            description:"Pagamento da venda #"+sale.number,
            referenceId:sale.id
          }});
        }
      }

      let createdAccounts:any[]=[];
      let entryPayment:any=null;
      if(String(b.paymentCondition||"") === "MISTO"){
        for(const part of mixedPayments){
          const amount=Number(part.amount||0);
          if(!Number.isFinite(amount)||amount<=0) throw new Error("Valor de pagamento misto inválido");
          if(!part.methodId) throw new Error("Selecione o meio de pagamento de cada parcela recebida");
          const method=await tx.paymentMethod.findUnique({where:{id:String(part.methodId)}});
          if(!method||!method.active) throw new Error("Meio de pagamento inválido");
          const session=method.isCash
            ? await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}})
            : null;
          if(method.isCash&&!session) throw new Error("Não há caixa aberto para registrar este recebimento");
          const payment=await tx.payment.create({data:{saleId:sale.id,methodId:method.id,amount,reference:part.reference?String(part.reference):undefined}});
          await enqueueAccountingEvent(tx, {
            eventType: "PAYMENT_RECEIVED",
            sourceType: "Payment",
            sourceId: payment.id,
            idempotencyKey: "PAYMENT_RECEIVED:" + payment.id,
            payload: { amount, entryDate: payment.paidAt.toISOString(), description: "Recebimento da venda #" + sale.number, paymentMethodId: method.id, paymentMethodName: method.name, isCash: method.isCash, cardMachineId: null, cardFeeAmount: 0, cardNetAmount: amount, reference: payment.reference ?? null },
          });
          if(method.isCash&&session){
            await tx.cashMovement.create({data:{organizationId:session.organizationId??null,
              sessionId:session.id,kind:"ENTRADA",amount,description:"Pagamento da venda #"+sale.number+" — composição mista",referenceId:sale.id}});
          }
          if(!entryPayment) entryPayment=payment;
        }
        if(receivableAmount>0){
          const due=new Date(String(b.receivable.dueDate));
          const intendedMethodId=b.receivable.methodId?String(b.receivable.methodId):null;
          let intendedMethodName="";
          if(intendedMethodId){
            const intended=await tx.paymentMethod.findUnique({where:{id:intendedMethodId}});
            if(!intended||!intended.active) throw new Error("Meio de pagamento futuro inválido");
            intendedMethodName=intended.name;
          }
          createdAccounts.push(await tx.account.create({
            data:{
              type:"RECEBER",
              description:"Saldo da venda #"+sale.number,
              customerId:customer.id,
              saleId:sale.id,
              dueDate:due,
              amount:receivableAmount,
              paidAmount:0,
              status:"PENDENTE",
              notes:"Saldo a receber posteriormente"+(intendedMethodName?" · meio previsto: "+intendedMethodName:"")
            }
          }));
        }
      }
      if(installments>0){
        const balance=Math.max(0,total-entryAmount);
        const firstDue=new Date(String(b.firstDueDate||new Date().toISOString()));
        if(Number.isNaN(firstDue.getTime())) throw new Error("Data da primeira parcela inválida");
        const installmentValue=Number((balance/installments).toFixed(2));
        let accumulated=0;
        for(let i=1;i<=installments&&balance>=0.01;i++){
          const amount=i===installments?Number((balance-accumulated).toFixed(2)):installmentValue;
          accumulated+=amount;
          const due=new Date(firstDue);
          due.setMonth(due.getMonth()+(i-1));
          createdAccounts.push(await tx.account.create({
            data:{
              type:"RECEBER",
              description:"Carnê venda #"+sale.number+" — parcela "+i+"/"+installments,
              customerId:customer.id,
              saleId:sale.id,
              dueDate:due,
              amount,
              paidAmount:0,
              status:"PENDENTE",
              notes:"Parcela gerada automaticamente pelo PDV"
            }
          }));
        }
        if(entryAmount>0){
          const method=await tx.paymentMethod.findUnique({where:{id:paymentMethodId!}});
          if(!method||!method.active) throw new Error("Meio de pagamento da entrada inválido");
          if(method.isCash){
            const session=await tx.cashSession.findFirst({where:{closedAt:null},orderBy:{openedAt:"desc"}});
            if(!session) throw new Error("Não há caixa aberto para registrar a entrada");
            await tx.cashMovement.create({data:{organizationId:session.organizationId??null,
              sessionId:session.id,kind:"ENTRADA",amount:entryAmount,description:"Entrada da venda #"+sale.number,referenceId:sale.id}});
          }
          entryPayment=await tx.payment.create({data:{saleId:sale.id,methodId:method.id,amount:entryAmount,reference:b.entryReference||undefined}});
          await enqueueAccountingEvent(tx, {
            eventType: "PAYMENT_RECEIVED",
            sourceType: "Payment",
            sourceId: entryPayment.id,
            idempotencyKey: "PAYMENT_RECEIVED:" + entryPayment.id,
            payload: { amount: entryAmount, entryDate: entryPayment.paidAt.toISOString(), description: "Recebimento da entrada da venda #" + sale.number, paymentMethodId: method.id, paymentMethodName: method.name, isCash: method.isCash, cardMachineId: null, cardFeeAmount: 0, cardNetAmount: entryAmount, reference: entryPayment.reference ?? null },
          });
        }
      }

      if(Array.isArray(b.stock)){
        const requested=new Map<string,number>();
        for(const item of b.stock){
          const productId=String(item.productId||"");
          const quantity=Number(item.quantity||0);
          if(!productId||quantity<=0) continue;
          if(!Number.isFinite(quantity)) throw new Error("Quantidade de estoque inválida");
          requested.set(productId,(requested.get(productId)||0)+quantity);
        }

        for(const [productId,quantity] of requested){
          const product=await tx.product.findUnique({where:{id:productId}});
          if(!product||!product.active) throw new Error("Produto de estoque inválido: "+productId);
          if(!product.stockControlled) continue;

          const lots=await tx.stockLot.findMany({
            where:{productId:product.id,archived:false,quantity:{gt:0}},
            orderBy:{receivedAt:"asc"}
          });
          let remaining=quantity;
          const consumedLots:{lotId:string,quantity:number}[]=[];
          for(const lot of lots){
            if(remaining<=0) break;
            const take=Math.min(Number(lot.quantity),remaining);
            if(take<=0) continue;
            const updated=await tx.stockLot.updateMany({
              where:{id:lot.id,quantity:{gte:take}},
              data:{quantity:{decrement:take}}
            });
            if(updated.count===1){ consumedLots.push({lotId:lot.id,quantity:take}); remaining-=take; }
          }
          if(remaining>0) throw new Error("Estoque insuficiente para "+product.description);

          const stockMovement=await tx.stockMovement.create({
            data:{
              organizationId:product.organizationId??null,
              productId:product.id,
              type:"SAIDA",
              quantity,
              reference:"VENDA",
              referenceId:sale.id,
              notes:"Saída por venda"
            }
          });
          if(consumedLots.length){
            await tx.stockMovementLot.createMany({
              data:consumedLots.map(link=>({
                organizationId:stockMovement.organizationId??null,
                movementId:stockMovement.id,
                lotId:link.lotId,
                quantity:link.quantity
              }))
            });
          }
        }
      }

      const productIds: string[] = Array.from(new Set<string>(items.map((item: any) => String(item.productId || "")).filter((id: string): id is string => id.length > 0)));
      for(const productId of productIds) await enqueuePublishedProductStockSync(tx,productId);
      await writeAudit(tx,{action:"CREATE",entity:"Sale",entityId:sale.id,userId:seller.id,metadata:{total:sale.total.toString(),items:sale.items.length}});
      return {...sale,accounts:createdAccounts,entryPayment,payments:createdPayments};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,maxWait:10000,timeout:20000});

    // Nullable composite tenant keys can prevent Prisma from hydrating nested items
    // in the create response. Re-read by the globally unique saleId after commit,
    // matching the scalar-key hydration used by GET /api/sales.
    const persistedItems = await db.saleItem.findMany({
      where: { saleId: result.id },
      orderBy: { id: "asc" }
    });
    return NextResponse.json({...result,items:persistedItems,siteSync:{queued:true}},{status:201});
  }catch(error){
    if (idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      const previous = await db.sale.findUnique({ where: { idempotencyKey }, include: { items: true, accounts: true, payments: true } }).catch(() => null);
      if (previous) return NextResponse.json({ ...previous, replayed: true }, { status: 200 });
    }
    if(error instanceof Error && (error.message==="UNAUTHORIZED" || error.message==="FORBIDDEN")){
      return apiError(error,"Não foi possível registrar a venda.");
    }
    console.error("[sales] Sale creation failed", { errorName: error instanceof Error ? error.name : "UnknownError", code: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined, message: error instanceof Error ? error.message : "Unknown error" });
    const safeMessage = error instanceof Error && !/^P\d{4}$/.test(error.message) ? error.message : "Não foi possível registrar a venda. Consulte o identificador técnico nos logs.";
    return NextResponse.json({error:safeMessage,code:"SALES_VALIDATION"},{status:400});
  }
}

export async function GET(){
  try{
    const tenant=await requireTenantRole(["ADMIN","GERENTE","VENDEDOR","FINANCEIRO"]);
    if(!hasPermission(tenant.organizationRole,tenant.permissions,"vendas")) throw new Error("FORBIDDEN");
    const rows=await db.sale.findMany({
      where:isOwnerInstance()
        ? {OR:[{organizationId:tenant.organizationId},{organizationId:null}]}
        : {organizationId:tenant.organizationId},
      orderBy:{createdAt:"desc"},
      take:100,
      include:{
        fiscalDocument:true,
        frameAdaptationOrder:true
      }
    });

    const customerIds=Array.from(new Set<string>(rows.map((sale:any)=>sale.customerId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const sellerIds=Array.from(new Set<string>(rows.map((sale:any)=>sale.sellerId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const orderIds=Array.from(new Set<string>(rows.map((sale:any)=>sale.orderId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const saleIds=rows.map((sale:any)=>sale.id);
    const [customers,sellers,orders,items,payments,accounts]=await Promise.all([
      customerIds.length?db.customer.findMany({where:{id:{in:customerIds}},select:{id:true,name:true,cpfCnpj:true,phone:true}}):Promise.resolve([]),
      sellerIds.length?db.user.findMany({where:{id:{in:sellerIds}},select:{id:true,name:true}}):Promise.resolve([]),
      orderIds.length?db.opticalOrder.findMany({where:{id:{in:orderIds}},select:{id:true,number:true,status:true}}):Promise.resolve([]),
      saleIds.length?db.saleItem.findMany({where:{saleId:{in:saleIds}}}):Promise.resolve([]),
      saleIds.length?db.payment.findMany({where:{saleId:{in:saleIds}},orderBy:{paidAt:"asc"}}):Promise.resolve([]),
      saleIds.length?db.account.findMany({where:{saleId:{in:saleIds}},orderBy:{dueDate:"asc"}}):Promise.resolve([])
    ]);
    const productIds=Array.from(new Set<string>(items.map((item:any)=>item.productId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const products=productIds.length?await db.product.findMany({where:{id:{in:productIds}},select:{id:true,code:true,description:true}}):[];
    const methodIds=Array.from(new Set<string>(payments.map((payment:any)=>payment.methodId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const cardMachineIds=Array.from(new Set<string>(payments.map((payment:any)=>payment.cardMachineId).filter((id:any):id is string=>typeof id==="string"&&id.length>0)));
    const [paymentMethods,cardMachines]=await Promise.all([
      methodIds.length?db.paymentMethod.findMany({where:{id:{in:methodIds}},select:{id:true,name:true,isCash:true}}):Promise.resolve([]),
      cardMachineIds.length?db.cardMachine.findMany({where:{id:{in:cardMachineIds}},select:{id:true,name:true}}):Promise.resolve([])
    ]);
    const paymentMethodById=new Map(paymentMethods.map((method:any)=>[method.id,method]));
    const cardMachineById=new Map(cardMachines.map((machine:any)=>[machine.id,machine]));
    const paymentsBySale=new Map<string,any[]>();
    for(const payment of payments){
      const list=paymentsBySale.get(payment.saleId)||[];
      list.push({...payment,method:paymentMethodById.get(payment.methodId)||null,cardMachine:payment.cardMachineId?cardMachineById.get(payment.cardMachineId)||null:null});
      paymentsBySale.set(payment.saleId,list);
    }
    const accountsBySale=new Map<string,any[]>();
    for(const account of accounts){
      if(!account.saleId) continue;
      const list=accountsBySale.get(account.saleId)||[];
      list.push(account);
      accountsBySale.set(account.saleId,list);
    }
    const customerById=new Map(customers.map((customer:any)=>[customer.id,customer]));
    const sellerById=new Map(sellers.map((seller:any)=>[seller.id,seller]));
    const orderById=new Map(orders.map((order:any)=>[order.id,order]));
    const productById=new Map(products.map((product:any)=>[product.id,product]));
    const itemsBySale=new Map<string,any[]>();
    for(const item of items){
      const list=itemsBySale.get(item.saleId)||[];
      list.push({...item,product:item.productId?productById.get(item.productId)||null:null});
      itemsBySale.set(item.saleId,list);
    }
    const hydrated=rows.map((sale:any)=>({
      ...sale,
      customer:sale.customerId?customerById.get(sale.customerId)||null:null,
      seller:sellerById.get(sale.sellerId)||null,
      order:sale.orderId?orderById.get(sale.orderId)||null:null,
      items:itemsBySale.get(sale.id)||[],
      payments:paymentsBySale.get(sale.id)||[],
      accounts:accountsBySale.get(sale.id)||[]
    }));
    return NextResponse.json(hydrated);
  }catch(error){
    return apiError(error,"Não foi possível carregar as vendas.");
  }
}