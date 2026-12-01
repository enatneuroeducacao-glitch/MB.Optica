export type DocumentFormat = "A4" | "THERMAL_58MM";

export type DocumentField = { label: string; value: string | number | null | undefined };
export type DocumentSection = { title: string; fields?: DocumentField[]; paragraphs?: string[] };
export type DocumentPayload = {
  format?: DocumentFormat;
  store?: { name?: string; subtitle?: string; document?: string; address?: string; phone?: string };
  title: string;
  number: string;
  issuedAt: string | Date;
  customer?: DocumentField[];
  sections?: DocumentSection[];
  table?: { columns: string[]; rows: Array<Array<string | number>> };
  totals?: Array<{ label: string; value: string; emphasis?: boolean }>;
  notes?: string[];
  footer?: string;
  validation?: { computedTotal: number; declaredTotal: number; tolerance?: number };
};

const special: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86,
  "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c,
  "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
  "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b,
  "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f
};

function winAnsiHex(value: string): string {
  let result = "";
  for (const char of value) {
    const code = special[char] ?? char.codePointAt(0)!;
    const byte = code >= 32 && code <= 255 ? code : 63;
    result += byte.toString(16).padStart(2, "0");
  }
  return result.toUpperCase();
}

function wrapText(value: string, maxChars: number): string[] {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return [""];
  const words = normalized.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (word.length > maxChars) {
      if (line) { lines.push(line); line = ""; }
      for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars));
      continue;
    }
    const next = line ? line + " " + word : word;
    if (next.length > maxChars && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export function validateDocumentPayload(payload: DocumentPayload): void {
  if (!payload || typeof payload !== "object") throw new Error("Documento não informado.");
  if (!payload.title?.trim()) throw new Error("O documento precisa de um título.");
  if (!payload.number?.trim()) throw new Error("O documento precisa de uma numeração.");
  const issued = payload.issuedAt instanceof Date ? payload.issuedAt : new Date(payload.issuedAt);
  if (Number.isNaN(issued.getTime())) throw new Error("Data de emissão inválida.");
  if (!payload.sections?.length && !payload.table?.rows?.length && !payload.customer?.length) {
    throw new Error("Documento sem conteúdo. A emissão foi bloqueada.");
  }
  if (payload.table) {
    if (!payload.table.columns.length) throw new Error("Tabela sem colunas.");
    if (payload.table.rows.some(row => row.length !== payload.table!.columns.length)) {
      throw new Error("A tabela contém linhas incompletas. Confira os dados antes de emitir.");
    }
  }
  if (payload.validation) {
    const { computedTotal, declaredTotal, tolerance = 0.05 } = payload.validation;
    if (!Number.isFinite(computedTotal) || !Number.isFinite(declaredTotal)) {
      throw new Error("Não foi possível validar os valores do documento.");
    }
    if (Math.abs(computedTotal - declaredTotal) > tolerance) {
      throw new Error("Os valores não conferem. A emissão do documento foi bloqueada para evitar divergência.");
    }
  }
}

export function buildQuoteDocument(quote: any): DocumentPayload {
  if (!quote?.customer?.name) throw new Error("O orçamento não possui cliente identificado.");
  if (!Array.isArray(quote.items) || quote.items.length === 0) throw new Error("O orçamento não possui itens.");
  const rows = quote.items.map((item: any) => {
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new Error("O orçamento possui quantidade ou preço inválido.");
    }
    return [
      String(item.description || "Item sem descrição"),
      String(item.kind || "—"),
      quantity.toLocaleString("pt-BR"),
      unitPrice.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      (quantity * unitPrice).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    ];
  });
  const subtotal = quote.items.reduce((sum: number, item: any) => sum + Number(item.quantity) * Number(item.unitPrice), 0);
  const discount = Number(quote.discount || 0);
  const surcharge = Number(quote.surcharge || 0);
  const total = Number(quote.total);
  if (![subtotal, discount, surcharge, total].every(Number.isFinite)) throw new Error("O orçamento contém valores inválidos.");
  const calculated = Math.max(0, subtotal - discount + surcharge);
  return {
    format: "A4",
    store: { name: "MB ÓPTICA", subtitle: "Gestão inteligente" },
    title: "ORÇAMENTO",
    number: "ORC-" + String(quote.number).padStart(6, "0"),
    issuedAt: quote.createdAt,
    customer: [
      { label: "Cliente", value: quote.customer.name },
      { label: "CPF/CNPJ", value: quote.customer.cpfCnpj || "Não informado" },
      { label: "Telefone", value: quote.customer.phone || "Não informado" },
      { label: "Vendedor", value: quote.seller?.name || "Não informado" }
    ],
    sections: [{
      title: "Condições comerciais",
      fields: [
        { label: "Validade", value: quote.validUntil ? new Date(quote.validUntil).toLocaleDateString("pt-BR") : "Não informada" },
        { label: "Pagamento", value: quote.paymentMethod || "A combinar" },
        { label: "Parcelas", value: quote.installments || "—" },
        { label: "Entrada", value: Number(quote.entryAmount || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Entrega prevista", value: quote.deliveryDate ? new Date(quote.deliveryDate).toLocaleDateString("pt-BR") : "Não informada" }
      ]
    }],
    table: { columns: ["Descrição", "Tipo", "Qtd.", "Valor unit.", "Total"], rows },
    totals: [
      { label: "Subtotal", value: subtotal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "Desconto", value: discount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "Acréscimo", value: surcharge.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "TOTAL", value: total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), emphasis: true }
    ],
    notes: quote.notes ? [String(quote.notes)] : [],
    footer: "Documento comercial emitido pelo MB Gestão Inteligente.",
    validation: { computedTotal: calculated, declaredTotal: total }
  };
}


export function buildSaleDocument(sale: any, format: DocumentFormat, title: "CUPOM NÃO FISCAL" | "RECIBO"): DocumentPayload {
  if (!sale?.number || !sale?.createdAt) throw new Error("Venda sem numeração ou data de emissão.");
  if (!sale?.customer?.name) throw new Error("Venda sem cliente identificado.");
  if (!Array.isArray(sale.items) || sale.items.length === 0) throw new Error("Venda sem itens registrados.");
  const items: Array<{ description: string; quantity: number; unitPrice: number; lineTotal: number }> = sale.items.map((item: any) => {
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice ?? 0);
    const lineTotal = Number(item.total ?? quantity * unitPrice);
    if (![quantity, unitPrice, lineTotal].every(Number.isFinite) || quantity <= 0 || unitPrice < 0 || lineTotal < 0) {
      throw new Error("A venda contém item com quantidade ou valor inválido.");
    }
    return { description: String(item.description || "Item"), quantity, unitPrice, lineTotal };
  });
  const subtotal = Number(sale.subtotal ?? items.reduce((sum: number, item: any) => sum + item.lineTotal, 0));
  const discount = Number(sale.discount || 0);
  const surcharge = Number(sale.surcharge || 0);
  const total = Number(sale.total);
  const paid = (sale.payments || []).filter((p: any) => !p.reversedAt).reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0);
  if (![subtotal, discount, surcharge, total, paid].every(Number.isFinite)) throw new Error("A venda contém valores financeiros inválidos.");
  const computedTotal = Math.max(0, subtotal - discount + surcharge);
  const payments = (sale.payments || []).filter((p: any) => !p.reversedAt);
  return {
    format,
    store: { name: "MB ÓPTICA", subtitle: "Gestão inteligente" },
    title,
    number: "VEN-" + String(sale.number).padStart(6, "0"),
    issuedAt: sale.createdAt,
    customer: [
      { label: "Cliente", value: sale.customer.name },
      { label: "CPF/CNPJ", value: sale.customer.cpfCnpj || "Não informado" },
      { label: "Vendedor", value: sale.seller?.name || "Não informado" }
    ],
    table: {
      columns: format === "THERMAL_58MM" ? ["Item", "Qtd.", "Total"] : ["Descrição", "Qtd.", "Unitário", "Total"],
      rows: items.map(item => format === "THERMAL_58MM"
        ? [item.description, item.quantity.toLocaleString("pt-BR"), item.lineTotal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })]
        : [item.description, item.quantity.toLocaleString("pt-BR"), item.unitPrice.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), item.lineTotal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })])
    },
    sections: [{
      title: "Pagamentos",
      paragraphs: payments.length
        ? payments.map((p: any) => String(p.method?.name || "Pagamento") + ": " + Number(p.amount || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }))
        : ["Nenhum pagamento registrado."]
    }],
    totals: [
      { label: "Subtotal", value: subtotal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "Desconto", value: discount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "Acréscimo", value: surcharge.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "TOTAL", value: total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), emphasis: true },
      { label: "Pago", value: paid.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
      { label: "Saldo", value: Math.max(0, total - paid).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }
    ],
    footer: "Documento comercial não fiscal. Obrigado pela preferência.",
    validation: { computedTotal, declaredTotal: total }
  };
}

export function buildFrameAdaptationDocument(sale: any): DocumentPayload {
  const order = sale?.frameAdaptationOrder;
  if (!order) throw new Error("Esta venda não possui ordem de montagem vinculada.");
  if (!sale?.customer?.name || !order.number) throw new Error("A ordem de montagem não possui cliente ou numeração.");
  return {
    format: "A4",
    store: { name: "MB ÓPTICA", subtitle: "Ordem de serviço para montagem e adaptação" },
    title: "ORDEM DE SERVIÇO — MONTAGEM",
    number: "OS-MONT-" + String(order.number).padStart(6, "0"),
    issuedAt: sale.createdAt,
    customer: [
      { label: "Cliente", value: sale.customer.name },
      { label: "CPF/CNPJ", value: sale.customer.cpfCnpj || "Não informado" },
      { label: "Telefone", value: sale.customer.phone || "Não informado" },
      { label: "Venda", value: "#" + sale.number },
      { label: "Vendedor", value: sale.seller?.name || "Não informado" }
    ],
    sections: [
      { title: "Identificação e controle", fields: [
        { label: "Laboratório", value: order.laboratory || "Não informado" },
        { label: "Data da venda", value: new Date(sale.createdAt).toLocaleString("pt-BR") }
      ]},
      { title: "Armações", fields: [
        { label: "Armação anterior", value: order.oldFrameDescription || "Não informada" },
        { label: "Armação nova", value: order.newFrameDescription || "Não informada" },
        { label: "Condição registrada", value: order.frameCondition || "Não avaliada" },
        { label: "Danos preexistentes", value: order.preexistingDamage || "Não informado" }
      ]},
      { title: "Lentes e serviço", fields: [
        { label: "Origem das lentes", value: order.lensSource === "LOJA" ? "Lentes fornecidas pela loja" : "Lentes pertencentes ao cliente" },
        { label: "Receita", value: order.prescriptionStatus === "COM_RECEITA" ? "Receita apresentada" : order.prescriptionStatus === "DADOS_CLIENTE" ? "Dados informados pelo cliente" : "Sem receita apresentada" },
        { label: "Tipo de lente", value: order.lensType || "Não informado" },
        { label: "Grau / dados", value: order.lensDegreeInfo || "Não informado" },
        { label: "Serviço", value: order.serviceType || "Não informado" },
        { label: "Cliente ciente", value: order.customerAcknowledged ? "Sim" : "Não confirmado" }
      ]},
      { title: "Observações técnicas", paragraphs: [String(order.inspectionNotes || "Sem observações."), "Referências/fotos: " + String(order.photoReferences || "Não informadas")] }
    ],
    footer: "Documento de controle de serviço — MB Óptica."
  };
}

export function buildOpticalOrderDocument(order: any): DocumentPayload {
  if (!order?.customer?.name || !order?.number) throw new Error("Pedido sem cliente ou numeração.");
  const prescription = order.prescription;
  const eyeFields = (side: "od" | "oe") => [
    ["ESF", prescription?.[side + "Sphere"]], ["CIL", prescription?.[side + "Cylinder"]],
    ["EIXO", prescription?.[side + "Axis"]], ["ADD", prescription?.[side + "Add"]],
    ["PRISMA", prescription?.[side + "Prism"]], ["BASE", prescription?.[side + "Base"]],
    ["DNP", prescription?.[side + "Dnp"]], ["ALTURA", prescription?.[side + "Height"]]
  ].map(([label, value]) => String(label) + ": " + String(value ?? "—")).join(" · ");
  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.length) throw new Error("O pedido não possui itens. A emissão foi bloqueada.");
  return {
    format: "A4",
    store: { name: "MB ÓPTICA", subtitle: "Pedido ao laboratório e ordem de serviço" },
    title: "PEDIDO / ORDEM DE SERVIÇO",
    number: "OS-" + String(order.number).padStart(6, "0"),
    issuedAt: order.createdAt,
    customer: [
      { label: "Cliente", value: order.customer.name },
      { label: "CPF/CNPJ", value: order.customer.cpfCnpj || "Não informado" },
      { label: "Telefone", value: order.customer.phone || "Não informado" },
      { label: "Laboratório", value: order.laboratory || "Não informado" }
    ],
    sections: [
      { title: "Prazos e situação", fields: [
        { label: "Entrega prevista", value: order.dueDate ? new Date(order.dueDate).toLocaleDateString("pt-BR") : "Não informada" },
        { label: "Status", value: String(order.status || "Não informado").replaceAll("_", " ") },
        { label: "Receita", value: prescription?.professional || "Não vinculada" },
        { label: "Data da receita", value: prescription?.date ? new Date(prescription.date).toLocaleDateString("pt-BR") : "—" }
      ]},
      { title: "Prescrição — OD", paragraphs: [eyeFields("od")] },
      { title: "Prescrição — OE", paragraphs: [eyeFields("oe")] },
      { title: "Medidas e observações", fields: [
        { label: "DP total", value: prescription?.pdTotal ?? "—" },
        { label: "Observações", value: order.notes || prescription?.notes || "Sem observações." }
      ]}
    ],
    table: {
      columns: ["Descrição", "Tipo", "Olho", "Qtd.", "Total"],
      rows: items.map((item: any) => {
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) throw new Error("Item do pedido contém quantidade ou valor inválido.");
        return [String(item.description || "Item"), String(item.kind || "—"), String(item.eye || "—"), quantity.toLocaleString("pt-BR"), (quantity * unitPrice).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })];
      })
    },
    totals: [{ label: "TOTAL DO PEDIDO", value: Number(order.total || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), emphasis: true }],
    footer: "Documento de produção e atendimento — MB Óptica."
  };
}


export function buildFinancialSummaryDocument(accounts: any[], summary: any): DocumentPayload {
  if (!Array.isArray(accounts)) throw new Error("Não foi possível carregar os títulos financeiros.");
  const rows = accounts.map((account: any) => {
    const amount = Number(account.amount);
    const paid = Number(account.paidAmount || 0);
    if (!Number.isFinite(amount) || !Number.isFinite(paid) || amount < 0 || paid < 0 || paid > amount + 0.05) {
      throw new Error("Existe título financeiro com valor inválido ou liquidação superior ao valor original. Confira a conciliação antes de emitir.");
    }
    const due = account.dueDate ? new Date(account.dueDate).toLocaleDateString("pt-BR") : "—";
    return [
      account.type === "PAGAR" ? "A pagar" : "A receber",
      String(account.description || "Lançamento"),
      String(account.customer?.name || account.supplier?.name || "—"),
      due,
      amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      paid.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      Math.max(0, amount - paid).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    ];
  });
  return {
    format: "A4",
    store: { name: "MB ÓPTICA", subtitle: "Demonstrativo financeiro — dados do banco local" },
    title: "DEMONSTRATIVO FINANCEIRO",
    number: "FIN-" + new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14),
    issuedAt: new Date(),
    sections: [{
      title: "Resumo financeiro",
      fields: [
        { label: "A receber em aberto", value: Number(summary?.receivable || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "A pagar em aberto", value: Number(summary?.payable || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Recebido hoje", value: Number(summary?.todayReceived || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Saldo de caixa", value: Number(summary?.cashBalance || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Títulos incluídos", value: String(accounts.length) }
      ]
    }],
    table: { columns: ["Tipo", "Descrição", "Cliente/fornecedor", "Vencimento", "Valor", "Pago", "Saldo"], rows },
    footer: "Demonstrativo gerencial. Os valores refletem os títulos carregados do banco de dados no momento da emissão e não substituem escrituração ou documentos fiscais."
  };
}

export function buildPayrollDocument(record: any): DocumentPayload {
  if (!record?.id || !record?.personName || !record?.competence) throw new Error("Registro de folha sem identificação, pessoa ou competência.");
  const gross = Number(record.grossAmount);
  const net = Number(record.netAmount);
  const totalCost = Number(record.totalCost);
  if (![gross, net, totalCost].every(Number.isFinite) || gross < 0 || net < 0 || totalCost < 0 || net > gross + 0.05) {
    throw new Error("Os valores do demonstrativo de folha estão inconsistentes.");
  }
  const inss = Number(record.inssAmount ?? record.inss ?? 0);
  const irrf = Number(record.irrfAmount ?? record.irrf ?? 0);
  const other = Number(record.otherDiscounts || 0);
  const competence = new Date(record.competence);
  return {
    format: "A4",
    store: { name: "MB ÓPTICA", subtitle: "Demonstrativo financeiro de remuneração" },
    title: record.type === "PROLABORE" ? "DEMONSTRATIVO DE PRÓ-LABORE" : "DEMONSTRATIVO DE SALÁRIO",
    number: "FOL-" + String(record.id).slice(0, 12),
    issuedAt: record.createdAt || record.competence,
    customer: [
      { label: "Pessoa", value: record.personName },
      { label: "Função", value: record.role || "Não informada" },
      { label: "Competência", value: competence.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) },
      { label: "Situação", value: record.status || "Não informada" }
    ],
    sections: [{
      title: "Composição",
      fields: [
        { label: "Remuneração bruta", value: gross.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "INSS", value: inss.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "IRRF", value: irrf.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Outros descontos", value: other.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        { label: "Observações", value: record.notes || "—" }
      ]
    }],
    totals: [
      { label: "LÍQUIDO", value: net.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), emphasis: true },
      { label: "Custo total estimado", value: totalCost.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }
    ],
    footer: "Demonstrativo gerencial do MB Gestão. Não substitui recibo oficial, eSocial, DCTFWeb ou orientação contábil."
  };
}

export function createDocumentPdf(payload: DocumentPayload): Blob {
  validateDocumentPayload(payload);
  const thermal = payload.format === "THERMAL_58MM";
  const width = thermal ? 164 : 595.28;
  const height = 841.89;
  const margin = thermal ? 9 : 38;
  const contentWidth = width - margin * 2;
  const fontBody = thermal ? 7.2 : 9;
  const lineHeight = thermal ? 10 : 14;
  const pages: string[] = [];
  let commands = "";
  let y = margin;

  const newPage = () => {
    if (commands) pages.push(commands);
    commands = "";
    y = margin;
  };
  const ensure = (needed: number) => { if (y + needed > height - margin) newPage(); };
  const text = (value: string, x: number, top: number, size = fontBody, bold = false) => {
    const baseline = height - top - size;
    commands += `BT /${bold ? "F2" : "F1"} ${size.toFixed(1)} Tf 1 0 0 1 ${x.toFixed(2)} ${baseline.toFixed(2)} Tm <${winAnsiHex(value)}> Tj ET\n`;
  };
  const rule = (top: number) => {
    const yy = height - top;
    commands += `0.65 w ${margin} ${yy.toFixed(2)} m ${(width - margin).toFixed(2)} ${yy.toFixed(2)} l S\n`;
  };
  const addParagraph = (value: string, size = fontBody, bold = false, indent = 0) => {
    const chars = Math.max(8, Math.floor((contentWidth - indent) / (size * 0.53)));
    const lines = wrapText(value, chars);
    for (const line of lines) {
      ensure(lineHeight + 2);
      text(line, margin + indent, y, size, bold);
      y += lineHeight;
    }
  };
  const addHeading = (value: string) => {
    ensure(28);
    y += thermal ? 5 : 9;
    text(value.toLocaleUpperCase("pt-BR"), margin, y, thermal ? 8 : 10, true);
    y += thermal ? 13 : 17;
    rule(y);
    y += 6;
  };

  const storeName = payload.store?.name || "MB ÓPTICA";
  const issued = payload.issuedAt instanceof Date ? payload.issuedAt : new Date(payload.issuedAt);
  const dateLabel = issued.toLocaleString("pt-BR");
  text(storeName, margin, y, thermal ? 11 : 18, true); y += thermal ? 15 : 23;
  if (payload.store?.subtitle) { addParagraph(payload.store.subtitle, thermal ? 6.5 : 8); }
  if (payload.store?.document) addParagraph("CNPJ/CPF: " + payload.store.document);
  if (payload.store?.address) addParagraph(payload.store.address);
  if (payload.store?.phone) addParagraph("Telefone: " + payload.store.phone);
  rule(y + 2); y += thermal ? 10 : 15;
  addParagraph(payload.title, thermal ? 9 : 14, true);
  addParagraph("Nº " + payload.number);
  addParagraph("Emissão: " + dateLabel);
  if (payload.customer?.length) {
    addHeading("Identificação");
    for (const field of payload.customer) addParagraph(field.label + ": " + String(field.value ?? "—"));
  }
  for (const section of payload.sections || []) {
    addHeading(section.title);
    for (const field of section.fields || []) {
      if (thermal) addParagraph(field.label + ": " + String(field.value ?? "—"));
      else addParagraph(field.label + ": " + String(field.value ?? "—"));
    }
    for (const paragraph of section.paragraphs || []) addParagraph(paragraph);
  }
  if (payload.table) {
    addHeading("Itens");
    const columns = payload.table.columns;
    const colWidth = contentWidth / columns.length;
    const addRow = (cells: Array<string | number>, header = false) => {
      const size = thermal ? 6.1 : 7.3;
      const maxChars = Math.max(5, Math.floor((colWidth - 5) / (size * 0.5)));
      const wrapped = cells.map(cell => wrapText(String(cell), maxChars));
      const rowLines = Math.max(...wrapped.map(lines => lines.length));
      const rowHeight = rowLines * (thermal ? 8 : 10) + 5;
      ensure(rowHeight + 2);
      if (header) {
        commands += `0.9 w ${margin} ${(height-y).toFixed(2)} m ${(width-margin).toFixed(2)} ${(height-y).toFixed(2)} l S\n`;
      }
      for (let c = 0; c < wrapped.length; c++) {
        wrapped[c].forEach((line, lineIndex) => {
          text(line, margin + c * colWidth + 2, y + 2 + lineIndex * (thermal ? 8 : 10), size, header);
        });
      }
      y += rowHeight;
      rule(y);
    };
    addRow(columns, true);
    for (const row of payload.table.rows) addRow(row);
  }
  if (payload.totals?.length) {
    addHeading("Totais");
    for (const total of payload.totals) {
      ensure(lineHeight + 3);
      text(total.label, margin, y, total.emphasis ? (thermal ? 8 : 11) : fontBody, Boolean(total.emphasis));
      const valueWidth = Math.min(contentWidth * 0.55, total.value.length * (thermal ? 4 : 5.3));
      text(total.value, width - margin - valueWidth, y, total.emphasis ? (thermal ? 8 : 11) : fontBody, Boolean(total.emphasis));
      y += lineHeight + (total.emphasis ? 2 : 0);
    }
  }
  if (payload.notes?.length) {
    addHeading("Observações");
    for (const note of payload.notes) addParagraph(note);
  }
  if (payload.footer) {
    ensure(30);
    y += 8; rule(y); y += 6;
    addParagraph(payload.footer, thermal ? 6 : 7);
  }
  pages.push(commands);

  const objects: string[] = [];
  const addObject = (value: string) => { objects.push(value); return objects.length; };
  const catalogId = addObject("");
  const pagesId = addObject("");
  const regularFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const stream of pages) {
    const streamId = addObject(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    const pageId = addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${width.toFixed(2)} ${height.toFixed(2)}] /Resources << /Font << /F1 ${regularFontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${streamId} 0 R >>`);
    pageIds.push(pageId);
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => id + " 0 R").join(" ")}] /Count ${pageIds.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}

export function documentFilename(payload: DocumentPayload): string {
  const safe = (payload.number || payload.title).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
  return "MB-Optica-" + safe + ".pdf";
}
