import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";

const db = new PrismaClient();
const base = process.env.INTEGRATION_BASE_URL || "http://127.0.0.1:3000";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error("ASSERTION: " + message);
}
function money(v: any) { return Number(v || 0); }

async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(base + path, init);
  const raw = await r.text();
  const body = raw ? JSON.parse(raw) : {};
  if (!r.ok) throw new Error(`${init.method || "GET"} ${path} -> ${r.status}: ${JSON.stringify(body)}`);
  return { body };
}

async function main() {
  const secret = process.env.AUTH_SECRET;
  assert(secret && secret.length >= 32, "AUTH_SECRET ausente");

  await api("/api/health");
  const healthResponse = await fetch(base + "/api/health");
  assert(healthResponse.status === 200, "public health endpoint must remain accessible");
  assert(healthResponse.headers.get("x-content-type-options") === "nosniff", "security header X-Content-Type-Options is missing");
  assert(healthResponse.headers.get("x-frame-options") === "DENY", "security header X-Frame-Options is missing");
  assert(healthResponse.headers.get("referrer-policy") === "strict-origin-when-cross-origin", "security header Referrer-Policy is missing");
  assert(healthResponse.headers.get("permissions-policy") === "camera=(), microphone=(), geolocation=()", "security header Permissions-Policy is missing");

  const privateApiChecks: Array<[string, string]> = [
    ["GET", "/api/sales"],
    ["POST", "/api/sales"],
    ["GET", "/api/orders"],
    ["POST", "/api/orders"],
    ["GET", "/api/finance/accounts"],
    ["POST", "/api/finance/accounts"],
    ["POST", "/api/finance/accounts/pay"],
    ["GET", "/api/financeiro"],
    ["POST", "/api/financeiro"],
    ["GET", "/api/stock"],
    ["GET", "/api/stock/movements"],
    ["POST", "/api/stock/adjustment"],
    ["POST", "/api/stock/entry"],
    ["POST", "/api/stock/exit"],
    ["POST", "/api/stock/devolution"],
    ["POST", "/api/stock/inventory"],
    ["GET", "/api/dashboard"],
    ["GET", "/api/dashboard/economic-health"],
    ["GET", "/api/gestao/indicadores"],
    ["GET", "/api/relatorios"],
    ["GET", "/api/cash/session"],
    ["POST", "/api/cash/session"],
    ["GET", "/api/cash/summary"],
    ["POST", "/api/cash/close"],
    ["POST", "/api/cash/movement"],
    ["GET", "/api/payment-methods"],
    ["POST", "/api/payment-methods"],
    ["PATCH", "/api/payment-methods/unauthenticated-test"],
    ["GET", "/api/pix-keys"],
    ["POST", "/api/pix-keys"],
    ["DELETE", "/api/pix-keys?id=unauthenticated-test"],
    ["PATCH", "/api/orders/unauthenticated-test/status"],
    ["POST", "/api/stock/adjustment"],
    ["POST", "/api/stock/entry"],
    ["POST", "/api/stock/exit"],
    ["POST", "/api/stock/devolution"],
    ["POST", "/api/stock/inventory"],
  ];
  for (const [method, path] of privateApiChecks) {
    const response = await fetch(base + path, {
      method,
      headers: method === "GET" ? undefined : { "content-type": "application/json" },
      body: method === "GET" ? undefined : "{}",
    });
    assert(response.status === 401, `${method} ${path} must return HTTP 401 without a session; received ${response.status}`);
  }

  const invalidSession = await fetch(base + "/api/sales", {
    headers: { cookie: "mb_optica_session=invalid-token" },
  });
  assert(invalidSession.status === 401, "private API must reject an invalid session token");

  const suffix = Date.now().toString();
  const user = await db.user.create({
    data: { name: "CI Financial Test", email: `ci-${suffix}@mb-optica.local`, role: "ADMIN", active: true }
  });
  const organization = await db.organization.create({
    data: { name: "CI Financial Test Organization", slug: `ci-financial-${suffix}` }
  });
  await db.organizationMembership.create({
    data: { organizationId: organization.id, userId: user.id, role: "ADMIN", active: true }
  });

  const token = await new SignJWT({
    userId: user.id,
    role: user.role,
    version: user.sessionVersion,
    permissions: {}
  }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));
  const headers = { "content-type": "application/json", cookie: `mb_optica_session=${token}` };

  const customer = await db.customer.create({
    data: { name: "CI Cliente Financeiro", cpfCnpj: `9${suffix.slice(-10)}`, active: true }
  });

  // Regression: a legacy optical order may still have a NULL organizationId
  // after its customer has been assigned to the active organization. The
  // owner instance must be able to convert it into a sale without losing lines.
  const tenantCustomer = await db.customer.create({
    data: {
      name: "CI Cliente com organização",
      cpfCnpj: `8${suffix.slice(-10)}`,
      organizationId: organization.id,
      active: true
    }
  });
  const lastOrderNumber = await db.opticalOrder.aggregate({ _max: { number: true } });
  const legacyOrder = await db.opticalOrder.create({
    data: {
      number: (lastOrderNumber._max.number ?? 0) + 1,
      organizationId: null,
      customerId: tenantCustomer.id,
      status: "PEDIDO",
      total: 125
    }
  });
  await db.opticalOrderItem.create({
    data: {
      orderId: legacyOrder.id,
      organizationId: null,
      description: "Lente CI pedido legado",
      kind: "LENTE",
      quantity: 1,
      unitPrice: 125
    }
  });
  const ordersList = await api("/api/orders", { headers });
  const legacyOrderListed = ordersList.body.find((order:any) => order.id === legacyOrder.id);
  assert(legacyOrderListed?.customer?.name === tenantCustomer.name, "listagem de pedidos resolve cliente legado por ID");
  assert(legacyOrderListed?.items?.length === 1, "listagem de pedidos recupera itens com organizationId nulo");

  const legacyOrderSale = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: tenantCustomer.id,
      sellerId: user.id,
      saleType: "PEDIDO_OPTICO",
      orderId: legacyOrder.id,
      items: []
    })
  });
  assert(legacyOrderSale.body.orderId === legacyOrder.id, "venda preserva o vínculo com o pedido óptico legado");
  assert(money(legacyOrderSale.body.total) === 125, "venda importa o total real do pedido legado");
  const persistedLegacySaleItem = await db.saleItem.findFirst({
    where: { saleId: legacyOrderSale.body.id, organizationId: null }
  });
  assert(persistedLegacySaleItem?.description === "Lente CI pedido legado", "item da venda legada foi persistido corretamente");
  assert(legacyOrderSale.body.items?.length === 1, "resposta da venda devolve as linhas do pedido legado mesmo com organizationId nulo");
  assert(legacyOrderSale.body.items[0].description === "Lente CI pedido legado", "resposta da venda preserva a descrição original do item do pedido");
  assert(legacyOrderSale.body.organizationId === null, "venda vinculada mantém a chave de organização legada para respeitar a relação composta");

  const prescription = await api("/api/prescriptions", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, professional: "CI Optometrista",
      odDnp: "31", oeDnp: "32,5", pdTotal: "999"
    })
  });
  assert(Math.abs(money(prescription.body.pdTotal) - 63.5) < .01, "DNP total calculada no servidor");
  const prescriptionList = await api("/api/prescriptions?customerId=" + encodeURIComponent(customer.id), { headers });
  assert(prescriptionList.body.some((item:any) => item.id === prescription.body.id), "receita recém-criada confirmada na consulta do cliente");
  const product = await db.product.create({
    data: { code: "CI-FIN-" + suffix, description: "Produto CI Financeiro", cost: 40, salePrice: 120, stockControlled: true, active: true }
  });
  const lot = await db.stockLot.create({ data: { productId: product.id, quantity: 10, cost: 40, description: "Lote CI" } });
  const cash = await db.paymentMethod.create({ data: { name: "CI Dinheiro " + suffix, isCash: true } });
  const pix = await db.paymentMethod.create({ data: { name: "CI Pix " + suffix, isCash: false } });
  const card = await db.paymentMethod.create({ data: { name: "CI Cartão " + suffix, isCash: false } });

  const opened = await api("/api/cash/session", {
    method: "POST", headers, body: JSON.stringify({ openingCash: 100, openingReason: "INICIO_EXPEDIENTE", notes: "Abertura automatizada do teste integrado" })
  });

  // Venda à vista deve criar pagamento, evento contábil e movimento de caixa
  // atomicamente, sem uma segunda chamada para /api/payments.
  const atomicSale = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, sellerId: user.id, paymentCondition: "AVISTA",
      paymentMethodId: cash.id,
      items: [{ description: "Venda à vista atômica", quantity: 1, unitPrice: 15 }]
    })
  });
  assert(atomicSale.body.payments?.length === 1, "pagamento criado junto com a venda à vista");
  assert(money(atomicSale.body.payments[0].amount) === 15, "valor do recebimento atômico");
  assert(await db.accountingEvent.findUnique({ where: { idempotencyKey: "PAYMENT_RECEIVED:" + atomicSale.body.payments[0].id } }), "evento contábil do recebimento atômico");
  assert(await db.cashMovement.findFirst({ where: { referenceId: atomicSale.body.id, kind: "ENTRADA", amount: 15 } }), "entrada no caixa do recebimento atômico");
  const salesList = await api("/api/sales", { headers });
  const atomicSaleListed = salesList.body.find((item:any) => item.id === atomicSale.body.id);
  assert(atomicSaleListed?.customer?.name === customer.name && atomicSaleListed?.items?.length === 1, "venda legada exibe cliente e itens por ID");
  assert(atomicSaleListed?.payments?.length === 1 && money(atomicSaleListed.payments[0].amount) === 15, "listagem de vendas recupera pagamento com organizationId nulo");
  assert(atomicSaleListed?.payments[0].method?.name === cash.name, "listagem de vendas recupera meio de pagamento legado por ID");

  let atomicFinance = await api("/api/financeiro", { headers });
  assert(Math.abs(money(atomicFinance.body.summary.received) - 15) < .01, "financeiro reconhece recebimento da venda atômica");
  const atomicFinanceSale = atomicFinance.body.sales.find((item:any) => item.id === atomicSale.body.id);
  assert(atomicFinanceSale?.customer?.name === customer.name, "centro financeiro hidrata cliente de venda legada por ID");
  const businessMonthParts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const businessPart = (type: string) => Number(businessMonthParts.find(part => part.type === type)?.value || 0);
  const businessMonthStart = new Date(Date.UTC(businessPart("year"), businessPart("month") - 1, 1, 3));
  const nextBusinessMonthStart = new Date(Date.UTC(businessPart("year"), businessPart("month"), 1, 3));
  const expectedMonthlySales = await db.sale.aggregate({
    where: { canceled: false, createdAt: { gte: businessMonthStart, lt: nextBusinessMonthStart } },
    _count: { _all: true },
    _sum: { total: true }
  });
  const expectedMonthlyRevenue = money(expectedMonthlySales._sum.total);
  assert(Number(atomicFinance.body.summary.monthSalesCount) === expectedMonthlySales._count._all, "financeiro informa a quantidade de vendas da competência atual");
  assert(Math.abs(money(atomicFinance.body.summary.monthRevenue) - expectedMonthlyRevenue) < .01, "financeiro informa o faturamento da competência atual");
  assert(Math.abs(money(atomicFinance.body.summary.ticket) - (expectedMonthlySales._count._all ? expectedMonthlyRevenue / expectedMonthlySales._count._all : 0)) < .01, "ticket médio do financeiro usa somente as vendas da competência atual");
  await api("/api/sales/" + atomicSale.body.id + "/cancel", {
    method: "POST", headers, body: JSON.stringify({ reason: "Limpeza do teste de recebimento atômico" })
  });
  atomicFinance = await api("/api/financeiro", { headers });
  assert(Math.abs(money(atomicFinance.body.summary.received)) < .01, "estorno da venda atômica remove recebimento do resumo");

  let immediateWithoutMethodFailed = false;
  try {
    await api("/api/sales", {
      method: "POST", headers, body: JSON.stringify({
        customerId: customer.id, sellerId: user.id, paymentCondition: "AVISTA",
        items: [{ description: "Venda sem meio de recebimento", quantity: 1, unitPrice: 10 }]
      })
    });
  } catch {
    immediateWithoutMethodFailed = true;
  }
  assert(immediateWithoutMethodFailed, "bloqueio de venda à vista sem meio de recebimento");

  const sale = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, sellerId: user.id, discount: 20, installments: 2,
      entryAmount: 20, paymentMethodId: cash.id, paymentCondition: "Entrada + 2 parcelas",
      items: [{ productId: product.id, description: product.description, quantity: 1, unitPrice: 120, unitCost: 40 }],
      stock: [{ productId: product.id, quantity: 1 }]
    })
  });
  assert(money(sale.body.total) === 100, "desconto/total");
  assert(money(sale.body.entryPayment?.amount) === 20, "entrada");
  assert(sale.body.accounts?.length === 2, "parcelas");

  let currentLot = await db.stockLot.findUnique({ where: { id: lot.id } });
  assert(money(currentLot?.quantity) === 9, "baixa de estoque");
  const saleStockMovements=await db.stockMovement.findMany({where:{reference:"VENDA",referenceId:sale.body.id,type:"SAIDA"}});
  const saleStockLinks=await db.stockMovementLot.findMany({where:{movementId:{in:saleStockMovements.map(m=>m.id)}}});
  assert(saleStockMovements.length===1&&saleStockLinks.length===1&&saleStockLinks[0].lotId===lot.id&&Math.abs(money(saleStockLinks[0].quantity)-1)<.01,"rastreabilidade do lote na saída por venda");

  for (const [index, method] of [[0, pix], [1, card]] as const) {
    const settled = await api("/api/financeiro", {
      method: "POST", headers, body: JSON.stringify({
        action: "SETTLE_ACCOUNT", accountId: sale.body.accounts[index].id,
        amount: 40, methodId: method.id, reference: "CI-" + index,
        idempotencyKey: "CI-SETTLEMENT-" + suffix + "-" + index
      })
    });
    assert(settled.body.account.status === "PAGO", "quitação da parcela " + (index + 1));
  }
  const reports = await api("/api/relatorios", { headers });
  assert(Array.isArray(reports.body?.finance?.settlements), "relatório financeiro carrega liquidações sem falhar em relações legadas");


  let finance = await api("/api/financeiro", { headers });
  const paymentAudit = await db.payment.findMany({ where: { saleId: sale.body.id }, include: { method: { select: { name: true } } } });
  console.log("FINANCIAL_CYCLE_RECEIPT_DIAGNOSTIC", JSON.stringify({ expected: 100, summaryReceived: money(finance.body.summary.received), saleId: sale.body.id, saleTotal: money(sale.body.total), payments: paymentAudit.map(p => ({ amount: money(p.amount), method: p.method?.name, reversedAt: p.reversedAt })), accounts: await db.account.findMany({ where: { saleId: sale.body.id }, select: { amount: true, paidAmount: true, status: true } }) }));
  assert(Math.abs(money(finance.body.summary.received) - 100) < .01, "recebimento total antes do cancelamento (esperado 100; recebido " + money(finance.body.summary.received) + ")");

  await api("/api/sales/" + sale.body.id + "/cancel", {
    method: "POST", headers, body: JSON.stringify({ reason: "Teste integrado de devolução financeira", reference: "CI-ESTORNO-SETTLEMENTS" })
  });

  const canceled = await db.sale.findUnique({
    where: { id: sale.body.id },
    select: { canceled: true, organizationId: true }
  });
  assert(canceled?.canceled === true, "cancelamento");

  // Do not use nested relations for NULL/NULL tenant keys: PostgreSQL may
  // omit these rows. Assert the persisted children directly so empty arrays
  // cannot make every() pass vacuously.
  const canceledPayments = await db.payment.findMany({
    where: { saleId: sale.body.id, organizationId: canceled?.organizationId ?? null }
  });
  const canceledAccounts = await db.account.findMany({
    where: { saleId: sale.body.id, organizationId: canceled?.organizationId ?? null, type: "RECEBER" }
  });
  const canceledSettlements = canceledAccounts.length
    ? await db.accountSettlement.findMany({
        where: { accountId: { in: canceledAccounts.map(account => account.id) }, organizationId: canceled?.organizationId ?? null }
      })
    : [];
  assert(canceledPayments.length === 3, "cancelamento recupera os três pagamentos persistidos (entrada + duas liquidações)");
  assert(canceledPayments.every(payment => payment.reversedAt), "estorno dos pagamentos persistidos");
  assert(canceledAccounts.length === 2 && canceledAccounts.every(account => account.status === "CANCELADO" && money(account.paidAmount) === 0), "cancelamento das duas contas a receber");
  assert(canceledSettlements.length === 2 && canceledSettlements.every(settlement => settlement.reversedAt), "reversão das duas liquidações persistidas");

  currentLot = await db.stockLot.findUnique({ where: { id: lot.id } });
  assert(money(currentLot?.quantity) === 10, "recomposição do estoque");
  assert(await db.stockMovement.findFirst({ where: { reference: "CANCELAMENTO_VENDA", referenceId: sale.body.id, type: "DEVOLUCAO" } }), "movimento de devolução");

  // CashSession -> CashMovement uses a nullable composite tenant key.
  // Prisma relation includes can omit rows when both organizationId values are NULL;
  // read the persisted movements by their scalar keys so the balance assertion is real.
  const cashState = await db.cashSession.findUnique({
    where: { id: opened.body.id },
    select: { id: true, openingCash: true, organizationId: true }
  });
  const cashMovements = await db.cashMovement.findMany({
    where: { sessionId: opened.body.id, organizationId: cashState?.organizationId ?? null }
  });
  const ins = cashMovements.filter(m => ["ENTRADA", "REFORCO"].includes(m.kind)).reduce((a, m) => a + money(m.amount), 0);
  const outs = cashMovements.filter(m => ["SAIDA", "SANGRIA"].includes(m.kind)).reduce((a, m) => a + money(m.amount), 0);
  const cashBalanceAfterCancel = money(cashState?.openingCash) + ins - outs;
  console.log("CASH_BALANCE_AFTER_CANCEL_DIAGNOSTIC", JSON.stringify({
    openingCash: money(cashState?.openingCash),
    organizationId: cashState?.organizationId ?? null,
    movementCount: cashMovements.length,
    movements: cashMovements.map(m => ({
      kind: m.kind,
      amount: money(m.amount),
      description: m.description,
      referenceId: m.referenceId,
      organizationId: m.organizationId ?? null
    })),
    totalEntries: ins,
    totalExits: outs,
    calculatedBalance: cashBalanceAfterCancel
  }));
  assert(outs === 35, "o cancelamento deve registrar R$ 35,00 em saídas de caixa (R$ 15,00 + R$ 20,00); registrado " + outs);
  assert(
    Math.abs(cashBalanceAfterCancel - money(cashState?.openingCash)) < .01,
    "saldo do caixa após devolução (abertura " + money(cashState?.openingCash) +
      ", entradas " + ins + ", saídas " + outs + ", saldo calculado " + cashBalanceAfterCancel + ")"
  );

  finance = await api("/api/financeiro", { headers });
  assert(Math.abs(money(finance.body.summary.received)) < .01, "recebimentos estornados");

  const salePix = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, sellerId: user.id,
      items: [{ description: "Teste Pix", quantity: 1, unitPrice: 50 }]
    })
  });
  await api("/api/payments", {
    method: "POST", headers, body: JSON.stringify({
      saleId: salePix.body.id, amount: 50, methodId: pix.id, reference: "CI-PIX"
    })
  });

  const saleCard = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, sellerId: user.id,
      items: [{ description: "Teste Cartão", quantity: 1, unitPrice: 70 }]
    })
  });
  await api("/api/payments", {
    method: "POST", headers, body: JSON.stringify({
      saleId: saleCard.body.id, amount: 70, methodId: card.id, reference: "CI-CARD"
    })
  });

  finance = await api("/api/financeiro", { headers });
  assert(Math.abs(money(finance.body.summary.received) - 120) < .01, "Pix + cartão");

  for (const id of [salePix.body.id, saleCard.body.id]) {
    await api("/api/sales/" + id + "/cancel", {
      method: "POST", headers, body: JSON.stringify({ reason: "Teste integrado de estorno", reference: "CI-ESTORNO-" + id })
    });
  }

  finance = await api("/api/financeiro", { headers });
  assert(Math.abs(money(finance.body.summary.received)) < .01, "saldo financeiro após estornos finais");

  const partialSale = await api("/api/sales", {
    method: "POST", headers, body: JSON.stringify({
      customerId: customer.id, sellerId: user.id,
      items: [{ productId: product.id, description: product.description, quantity: 2, unitPrice: 120, unitCost: 40 }],
      stock: [{ productId: product.id, quantity: 2 }]
    })
  });
  // Read the persisted line from the database rather than relying on the
  // POST response embedding nested Prisma relations. This verifies that the
  // sale item was actually committed and supplies the real ID to the return.
  const persistedPartialSale = partialSale.body.id
    ? await db.sale.findUnique({ where: { id: partialSale.body.id }, select: { id: true, organizationId: true } })
    : null;
  const persistedPartialItem = persistedPartialSale
    ? await db.saleItem.findFirst({
        where: {
          saleId: persistedPartialSale.id,
          organizationId: persistedPartialSale.organizationId
        },
        orderBy: { id: "asc" }
      })
    : null;
  const partialItemId = persistedPartialItem?.id;
  assert(partialSale.body.id, "venda para devolução parcial foi criada");
  // The local assert helper throws at runtime but does not act as a TypeScript
  // assertion signature. Use an explicit guard so strict null checks can
  // narrow this value before the persisted organizationId is accessed.
  if (!persistedPartialSale) {
    throw new Error("ASSERTION: venda persistida para devolução parcial");
  }
  assert(partialItemId, "item da venda foi persistido com a mesma chave de organização");
  assert(persistedPartialItem?.organizationId === persistedPartialSale?.organizationId, "item e venda preservam a mesma organização");

  await api("/api/payments", {
    method: "POST", headers, body: JSON.stringify({
      saleId: partialSale.body.id, amount: 240, methodId: cash.id, reference: "CI-PARTIAL-RETURN"
    })
  });

  currentLot = await db.stockLot.findUnique({ where: { id: lot.id } });
  assert(money(currentLot?.quantity) === 8, "baixa de estoque da devolução parcial");

  const partialStockMovements = await db.stockMovement.findMany({
    where: {
      reference: "VENDA",
      referenceId: partialSale.body.id,
      productId: product.id,
      type: "SAIDA"
    }
  });
  const partialStockLinks = await db.stockMovementLot.findMany({
    where: {
      movementId: { in: partialStockMovements.map(m => m.id) },
      organizationId: persistedPartialSale.organizationId
    }
  });
  assert(
    partialStockMovements.length === 1 &&
    partialStockLinks.length === 1 &&
    partialStockLinks[0].lotId === lot.id &&
    Math.abs(money(partialStockLinks[0].quantity) - 2) < .01,
    "vínculo do lote persiste na saída da venda parcial, inclusive com organização legada"
  );

  const partialReturn = await api("/api/sales/" + partialSale.body.id + "/return", {
    method: "POST", headers, body: JSON.stringify({
      reason: "Teste integrado de devolução parcial",
      refundMethodId: cash.id,
      items: [{ saleItemId: partialItemId, quantity: 1 }]
    })
  });
  assert(Math.abs(money(partialReturn.body.returnAmount) - 120) < .01, "valor da devolução parcial");
  assert(partialReturn.body.refund?.status === "REEMBOLSADO", "reembolso em dinheiro da devolução parcial");

  currentLot = await db.stockLot.findUnique({ where: { id: lot.id } });
  assert(money(currentLot?.quantity) === 9, "recomposição parcial do lote original");

  const partialMovement = await db.stockMovement.findFirst({
    where: { reference: "DEVOLUCAO_PARCIAL", referenceId: partialItemId, type: "DEVOLUCAO" }
  });
  assert(partialMovement && Math.abs(money(partialMovement.quantity) - 1) < .01, "movimento de devolução parcial");

  // Query movements by scalar keys: nullable composite relation includes may hide
  // valid cash movements for legacy/null-organization sessions.
  const partialCashSession = await db.cashSession.findUnique({
    where: { id: opened.body.id },
    select: { organizationId: true }
  });
  const partialCashMovements = await db.cashMovement.findMany({
    where: { sessionId: opened.body.id, organizationId: partialCashSession?.organizationId ?? null }
  });
  const partialRefundOut = partialCashMovements.find(m => m.referenceId === partialSale.body.id && m.kind === "SAIDA" && m.description.includes("Reembolso de devolução parcial"));
  assert(partialRefundOut && Math.abs(money(partialRefundOut.amount) - 120) < .01, "saída de caixa do reembolso parcial");

  let partialOverReturnFailed = false;
  try {
    await api("/api/sales/" + partialSale.body.id + "/return", {
      method: "POST", headers, body: JSON.stringify({
        reason: "Teste de bloqueio de quantidade",
        refundMethodId: cash.id,
        items: [{ saleItemId: partialItemId, quantity: 2 }]
      })
    });
  } catch {
    partialOverReturnFailed = true;
  }
  assert(partialOverReturnFailed, "bloqueio de devolução acima do saldo do item");

  const cashSummary = await api("/api/cash/summary", { headers });
  assert(cashSummary.body.session?.id === opened.body.id, "resumo da sessão aberta");
  assert(Array.isArray(cashSummary.body.payments), "histórico de recebimentos no resumo");
  assert(cashSummary.body.payments.every((payment:any) => payment.customer !== "Cliente não identificado"), "histórico do caixa resolve cliente em registros legados com organização nula");
  assert(cashSummary.body.payments.every((payment:any) => payment.method !== "Meio não identificado"), "histórico do caixa resolve meio de pagamento em registros legados com organização nula");
  assert(Array.isArray(cashSummary.body.movements), "histórico de movimentações no resumo");
  assert(Number.isFinite(money(cashSummary.body.totals.expectedCash)), "saldo esperado do caixa");
  assert(Math.abs(money(cashSummary.body.totals.nonCashPayments)) < .01, "recebimentos estornados não entram no resumo");
  assert(Math.abs(money(cashSummary.body.totals.cashPayments) - 240) < .01, "recebimento em dinheiro incluído no resumo");
  // Cash receipts already create ENTRADA movements. Do not add cashPayments
  // again to expectedCash or the same sale is counted twice.
  const cashSummarySession = await db.cashSession.findUnique({
    where: { id: opened.body.id },
    select: { id: true, openingCash: true, organizationId: true }
  });
  const persistedSummaryMovements = await db.cashMovement.findMany({
    where: { sessionId: opened.body.id, organizationId: cashSummarySession?.organizationId ?? null }
  });
  const persistedEntries = persistedSummaryMovements.filter(m => ["ENTRADA", "REFORCO"].includes(m.kind)).reduce((sum, m) => sum + money(m.amount), 0);
  const persistedExits = persistedSummaryMovements.filter(m => ["SAIDA", "SANGRIA"].includes(m.kind)).reduce((sum, m) => sum + money(m.amount), 0);
  const persistedExpectedCash = money(cashSummarySession?.openingCash) + persistedEntries - persistedExits;
  assert(Math.abs(money(cashSummary.body.totals.entries) - persistedEntries) < .01, "resumo do caixa inclui todas as entradas persistidas, inclusive registros legados");
  assert(Math.abs(money(cashSummary.body.totals.exits) - persistedExits) < .01, "resumo do caixa inclui todas as saídas persistidas, inclusive registros legados");
  assert(Math.abs(money(cashSummary.body.totals.expectedCash) - persistedExpectedCash) < .01, "saldo esperado corresponde às movimentações persistidas sem duplicar recebimentos em dinheiro");
  assert(money(cashSummary.body.totals.expectedCash) >= 0, "saldo esperado não negativo após os estornos e reembolso");

  const [dashboardConsistency, reportConsistency, financeConsistency] = await Promise.all([
    api("/api/dashboard", { headers }),
    api("/api/relatorios", { headers }),
    api("/api/financeiro", { headers })
  ]);
  assert(Math.abs(money(dashboardConsistency.body.cashBalance) - persistedExpectedCash) < .01, "dashboard calcula caixa com movimentações legadas organizationId nulo");
  assert(Math.abs(money(reportConsistency.body.summary.cashBalance) - persistedExpectedCash) < .01, "relatórios calculam caixa com movimentações legadas organizationId nulo");
  const currentMonthKey = businessPart("year") + "-" + String(businessPart("month")).padStart(2, "0");
  const reportMonth = reportConsistency.body.sales.monthly.find((row:any) => row.month === currentMonthKey);
  const currentMonthAggregate = await db.sale.aggregate({
    where: { canceled: false, createdAt: { gte: businessMonthStart, lt: nextBusinessMonthStart } },
    _count: { _all: true },
    _sum: { total: true }
  });
  assert(Number(reportMonth?.sales) === currentMonthAggregate._count._all, "relatório e financeiro usam a mesma quantidade de vendas da competência");
  assert(Math.abs(money(reportMonth?.total) - money(currentMonthAggregate._sum.total)) < .01, "relatório e financeiro usam o mesmo faturamento da competência");
  assert(Math.abs(money(financeConsistency.body.summary.monthRevenue) - money(reportMonth?.total)) < .01, "faturamento do centro financeiro coincide com o relatório mensal");

  let closeWithoutReasonFailed = false;
  try {
    await api("/api/cash/close", {
      method: "POST", headers, body: JSON.stringify({ closingCash: 100 })
    });
  } catch {
    closeWithoutReasonFailed = true;
  }
  assert(closeWithoutReasonFailed, "bloqueio de fechamento sem motivo");

  const closed = await api("/api/cash/close", {
    method: "POST", headers, body: JSON.stringify({
      closingCash: 100, closingReason: "FIM_EXPEDIENTE", notes: "Fechamento automatizado do teste integrado"
    })
  });
  assert(closed.body.session?.closedAt, "fechamento do caixa com motivo obrigatório");
  assert(Math.abs(money(closed.body.difference) - (100 - money(closed.body.expected))) < .01, "cálculo da diferença no fechamento");

  // Verify the confirmed October cutover: a legacy sale before 17/10 is excluded,
  // while the post-cutover sale is used consistently by reports, target and finance.
  await db.sale.update({where:{id:sale.body.id},data:{canceled:false,createdAt:new Date("2026-10-16T15:00:00.000Z")}});
  await db.sale.update({where:{id:partialSale.body.id},data:{createdAt:new Date("2026-10-20T15:00:00.000Z")}});
  const partialPaymentForOctober = await db.payment.findFirst({where:{saleId:partialSale.body.id,reversedAt:null}});
  if(!partialPaymentForOctober?.id) throw new Error("ASSERTION: pagamento ativo disponível para teste de competência");
  await db.payment.update({where:{id:partialPaymentForOctober.id},data:{paidAt:new Date("2026-11-15T15:00:00.000Z")}});
  const confirmedOctoberStart = new Date("2026-10-17T03:00:00.000Z");
  const novemberStart = new Date("2026-11-01T03:00:00.000Z");
  const decemberStart = new Date("2026-12-01T03:00:00.000Z");
  const expectedOctoberSales = await db.sale.aggregate({
    where:{canceled:false,createdAt:{gte:confirmedOctoberStart,lt:novemberStart}},
    _count:{_all:true},
    _sum:{total:true}
  });
  const expectedOctoberIds = (await db.sale.findMany({
    where:{canceled:false,createdAt:{gte:confirmedOctoberStart,lt:novemberStart}},
    select:{id:true}
  })).map((item:any)=>item.id);
  const expectedNovemberReceipts = await db.payment.aggregate({
    where:{saleId:{in:expectedOctoberIds},reversedAt:null,paidAt:{gte:novemberStart,lt:decemberStart}},
    _sum:{amount:true}
  });
  const [octoberReports,octoberTarget,octoberFinance] = await Promise.all([
    api("/api/relatorios",{headers}),
    api("/api/reports/monthly-target",{headers}),
    api("/api/financeiro",{headers})
  ]);
  const reportOctober = octoberReports.body.sales.monthly.find((item:any)=>item.month==="2026-10");
  const targetOctober = octoberTarget.body.basis.find((item:any)=>item.month==="2026-10");
  assert(Number(reportOctober?.sales)===expectedOctoberSales._count._all,"relatórios contam somente vendas a partir de 17/10");
  assert(Math.abs(money(reportOctober?.total)-money(expectedOctoberSales._sum.total))<.01,"relatórios usam faturamento real das vendas confirmadas de outubro");
  assert(Math.abs(money(targetOctober?.total)-money(expectedOctoberSales._sum.total))<.01,"meta adaptativa usa o mesmo faturamento confirmado de outubro");
  assert(Math.abs(money(octoberFinance.body.octoberReconciliation.salesRevenue)-money(expectedOctoberSales._sum.total))<.01,"financeiro concilia faturamento de outubro com os relatórios");
  assert(Math.abs(money(octoberFinance.body.octoberReconciliation.receivedInNovember)-money(expectedNovemberReceipts._sum.amount))<.01,"financeiro atribui recebimentos de outubro pagos em novembro ao fluxo de caixa de novembro");
  assert(Math.abs(money(octoberReports.body.octoberReconciliation.receivedInNovember)-money(expectedNovemberReceipts._sum.amount))<.01,"relatórios exibem recebimentos de novembro vinculados às vendas de outubro");

  console.log("INTEGRATION_FINANCIAL_CYCLE: PASS");
  console.log(JSON.stringify({ sale: sale.body.id, stock: money(currentLot?.quantity), received: money(finance.body.summary.received) }));
}

main().catch(error => {
  console.error("INTEGRATION_FINANCIAL_CYCLE: FAIL");
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
