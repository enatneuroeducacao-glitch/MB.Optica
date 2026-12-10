"use client";
import {useEffect,useMemo,useState} from "react";
import {StatusBadge} from "@/components/StatusBadge";

type Customer={id:string;name:string;cpfCnpj?:string|null;phone?:string|null;email?:string|null};
type Product={id:string;code:string;description:string;salePrice:number|string};
type Order=any;

const money=(v:any)=>Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const dateBR=(v:any)=>v?new Date(v).toLocaleDateString("pt-BR"):"—";
const labels:any={ORCAMENTO:"Orçamento",APROVADO:"Aprovado",PEDIDO:"Pedido",AGUARDANDO_LABORATORIO:"Aguardando laboratório",EM_PRODUCAO:"Em produção",RECEBIDO:"Recebido",CONFERENCIA:"Conferência",PRONTO:"Pronto",ENTREGUE:"Entregue"};
const next:any={PEDIDO:"AGUARDANDO_LABORATORIO",AGUARDANDO_LABORATORIO:"EM_PRODUCAO",EM_PRODUCAO:"RECEBIDO",RECEBIDO:"CONFERENCIA",CONFERENCIA:"PRONTO",PRONTO:"ENTREGUE"};

const emptyRx:any={professional:"",validUntil:"",odSphere:"",odCylinder:"",odAxis:"",odAdd:"",odPrism:"",odBase:"",odDnp:"",odHeight:"",oeSphere:"",oeCylinder:"",oeAxis:"",oeAdd:"",oePrism:"",oeBase:"",oeDnp:"",oeHeight:"",pdTotal:"",notes:""};
const newItem=()=>({productId:"",description:"",kind:"LENTE",quantity:"1",unitPrice:"0",eye:""});

export default function Atendimento(){
 const [stage,setStage]=useState("RECEITA"),[open,setOpen]=useState(true),[msg,setMsg]=useState(""),[loading,setLoading]=useState(true);
 useEffect(()=>{if(!msg)return;const text=msg.trim();const lower=text.toLocaleLowerCase("pt-BR");const kind=/(não foi possível|falha|erro|inválid|obrigatório|selecione|informe|não encontrado|bloqueou|não confirmou|não foi registrado)/i.test(text)?"error":/(sucesso|atualizad|criad|registrad|concluíd|confirmad|salvo|arquivado|excluído|aberto|fechado)/i.test(text)?"success":"info";const href=/sessão|acesso|permissão/i.test(lower)?"/configuracoes":"/atendimento";window.dispatchEvent(new CustomEvent("mb:notice",{detail:{title:kind==="error"?"Não foi possível concluir a operação — Atendimento":kind==="success"?"Atendimento — operação concluída":"Informação — Atendimento",detail:text,kind,actionHref:kind==="error"?href:undefined,actionLabel:kind==="error"?(href==="/configuracoes"?"Verificar acesso e permissões":"Abrir atendimento em nova aba"):undefined,code:kind==="error"?"ATENDIMENTO_OPERATION":undefined}}));setMsg("");},[msg]);

 const [customers,setCustomers]=useState<Customer[]>([]),[products,setProducts]=useState<Product[]>([]),[prescriptions,setPrescriptions]=useState<any[]>([]),[orders,setOrders]=useState<Order[]>([]),[suppliers,setSuppliers]=useState<any[]>([]),[supplierLoadError,setSupplierLoadError]=useState("");
 const [customerId,setCustomerId]=useState(""),[query,setQuery]=useState("");
 const todayISO=new Date().toISOString().slice(0,10);
 const [rx,setRx]=useState({...emptyRx}),[rxProfessional,setRxProfessional]=useState(""),[selectedPrescriptionId,setSelectedPrescriptionId]=useState("");
 const updateRxField=(key:string,value:string)=>{
  setRx((current:any)=>{
   const next={...current,[key]:value};
   if(key==="odDnp"||key==="oeDnp"){
    const odRaw=String(next.odDnp??"").trim();
    const oeRaw=String(next.oeDnp??"").trim();
    const od=Number(odRaw.replace(",","."));
    const oe=Number(oeRaw.replace(",","."));
    next.pdTotal=odRaw!==""&&oeRaw!==""&&Number.isFinite(od)&&Number.isFinite(oe)
      ?String(Number((od+oe).toFixed(2))).replace(".",",")
      :"";
   }
   return next;
  });
 };
 const [quoteRx,setQuoteRx]=useState(""),[quoteItems,setQuoteItems]=useState<any[]>([newItem()]),[quoteDiscount,setQuoteDiscount]=useState("0"),[quoteSurcharge,setQuoteSurcharge]=useState("0"),[quoteEntry,setQuoteEntry]=useState("0"),[quotePayment,setQuotePayment]=useState(""),[quoteNotes,setQuoteNotes]=useState("");
 const [orderRx,setOrderRx]=useState(""),[orderItems,setOrderItems]=useState<any[]>([newItem()]),[laboratory,setLaboratory]=useState(""),[dueDate,setDueDate]=useState(""),[orderNotes,setOrderNotes]=useState("");
 const [manualOSOpen,setManualOSOpen]=useState(false),[manualOSQuantity,setManualOSQuantity]=useState("1");
 const [orderDueDates,setOrderDueDates]=useState<Record<string,string>>({});
 const [selectedOrderIds,setSelectedOrderIds]=useState<Record<string,boolean>>({});
 const [bulkOrderStatus,setBulkOrderStatus]=useState("");
 const [bulkUpdating,setBulkUpdating]=useState(false);

 const load=async()=>{setLoading(true);try{const [p,r,o,s]=await Promise.all([fetch("/api/products",{cache:"no-store"}),fetch("/api/prescriptions",{cache:"no-store"}),fetch("/api/orders",{cache:"no-store"}),fetch("/api/suppliers",{cache:"no-store",credentials:"same-origin"})]);const [pd,rd,od,sd]=await Promise.all([p.json(),r.json(),o.json(),s.json().catch(()=>null)]);if(p.ok)setProducts(Array.isArray(pd)?pd:[]);if(r.ok)setPrescriptions(Array.isArray(rd)?rd:[]);if(o.ok)setOrders(Array.isArray(od)?od:[]);if(s.ok){setSuppliers(Array.isArray(sd)?sd:[]);setSupplierLoadError("")}else{setSuppliers([]);setSupplierLoadError(sd?.error||"Não foi possível carregar os fornecedores. Verifique a permissão do seu perfil.")}if(!p.ok||!r.ok||!o.ok)setMsg("Não foi possível carregar todos os dados do atendimento.")}catch{setMsg("Erro ao carregar o fluxo.")}finally{setLoading(false)}};
 useEffect(()=>{load()},[]);
 useEffect(()=>{const q=query.trim();if(customerId||q.length<3){if(!customerId&&q.length<3)setCustomers([]);return}const timer=setTimeout(async()=>{try{const r=await fetch("/api/customers?q="+encodeURIComponent(q),{cache:"no-store"});if(r.ok)setCustomers(await r.json())}catch{setCustomers([])}},250);return()=>clearTimeout(timer)},[query,customerId]);
 const customer=customers.find(c=>c.id===customerId);
 const customerRx=useMemo(()=>prescriptions.filter(r=>r.customerId===customerId),[prescriptions,customerId]);
 const matches=(text:string)=>products.filter(p=>(p.code+" "+p.description).toLowerCase().includes(text.toLowerCase())).slice(0,6);
 const qtotal=quoteItems.reduce((s,i)=>s+Number(i.quantity||0)*Number(i.unitPrice||0),0);
 const total=Math.max(0,qtotal-Number(quoteDiscount||0)+Number(quoteSurcharge||0));
 const ototal=orderItems.reduce((s,i)=>s+Number(i.quantity||0)*Number(i.unitPrice||0),0);
  const orderTotal=Math.max(0,ototal-Number(quoteDiscount||0));
 const selectCustomer=async(c:Customer)=>{
  setCustomerId(c.id);setQuery(c.name);setQuoteRx("");setOrderRx("");setSelectedPrescriptionId("");setRx({...emptyRx});setRxProfessional("");setMsg("Consultando receita cadastrada...");
  try{
   const response=await fetch("/api/prescriptions?customerId="+encodeURIComponent(c.id),{cache:"no-store",credentials:"same-origin"});
   const list=await response.json().catch(()=>null);
   if(!response.ok||!Array.isArray(list))throw new Error("Não foi possível consultar as receitas deste cliente.");
   setPrescriptions(prev=>[...list,...prev.filter((item:any)=>item.customerId!==c.id)]);
   const latest=list[0];
   if(latest){
    const values:any={...emptyRx};
    for(const key of Object.keys(emptyRx))values[key]=latest[key]===null||latest[key]===undefined?"":String(latest[key]);
    values.validUntil=latest.validUntil?String(latest.validUntil).slice(0,10):"";
    setRx(values);setRxProfessional(latest.professional||"");setSelectedPrescriptionId(latest.id);setQuoteRx(latest.id);setOrderRx(latest.id);
    setMsg("Receita cadastrada carregada automaticamente. Confira os dados e prossiga para o orçamento.");
   }else{
    setMsg("Este cliente ainda não possui receita cadastrada. Você pode preenchê-la nesta etapa.");
   }
  }catch(error){
   setMsg(error instanceof Error?error.message:"Não foi possível carregar a receita.");
  }
 };
 const saveRx=async()=>{if(!customerId){setMsg("Selecione o cliente.");return}if(selectedPrescriptionId){setQuoteRx(selectedPrescriptionId);setOrderRx(selectedPrescriptionId);setMsg("Receita existente vinculada ao atendimento. Prossiga para o orçamento.");setStage("ORCAMENTO");setOpen(true);return}setMsg("");try{const r=await fetch("/api/prescriptions",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",body:JSON.stringify({...rx,customerId,professional:rxProfessional})});const d=await r.json().catch(()=>null);if(!r.ok||!d?.id){setMsg(d?.detail||d?.error||"Não foi possível registrar a receita no banco de dados.");return}const verify=await fetch("/api/prescriptions?customerId="+encodeURIComponent(customerId),{cache:"no-store",credentials:"same-origin"});const list=await verify.json().catch(()=>null);if(!verify.ok||!Array.isArray(list)||!list.some((item:any)=>item.id===d.id)){setMsg("A receita foi enviada, mas não foi confirmada na consulta do cadastro. A etapa não será avançada para evitar perder a receita.");return}setPrescriptions(prev=>[d,...prev.filter((item:any)=>item.id!==d.id)]);setQuoteRx(d.id);setOrderRx(d.id);setSelectedPrescriptionId(d.id);setMsg("Receita registrada no cadastro e vinculada ao orçamento.");setStage("ORCAMENTO");setOpen(true)}catch(error){console.error("[atendimento] saveRx failed",error);setMsg("Não foi possível registrar a receita. Verifique a conexão e tente novamente.")}};
 const saveQuote=async()=>{if(!customerId||!quoteItems.length){setMsg("Selecione o cliente e informe os itens.");return}const r=await fetch("/api/quotes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({customerId,prescriptionId:quoteRx||null,discount:quoteDiscount,surcharge:quoteSurcharge,entryAmount:quoteEntry,paymentMethod:quotePayment||null,notes:quoteNotes||null,items:quoteItems.map(i=>({...i,productId:i.productId||null}))})});const d=await r.json();if(!r.ok){setMsg(d.error||"Erro ao criar orçamento.");return}setMsg("ORC-"+String(d.number).padStart(6,"0")+" criado. Itens carregados no pedido para evitar redigitação.");setOrderItems(quoteItems.map(i=>({...i,eye:i.eye||""})));setOrderRx(quoteRx);await load();setStage("PEDIDO");setOpen(true)};
 const saveOrder=async()=>{if(!customerId||!laboratory.trim()||!orderItems.length){setMsg("Cliente, laboratório e itens são obrigatórios.");return}setMsg("");try{const me=await fetch("/api/auth/me",{cache:"no-store",credentials:"same-origin"}).then(r=>r.json()),sellerId=me.user?.id||me.id;if(!sellerId){setMsg("Não foi possível identificar o vendedor responsável.");return}const r=await fetch("/api/orders",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",body:JSON.stringify({status:"PEDIDO",customerId,prescriptionId:orderRx||undefined,sellerId,laboratory,dueDate:dueDate||undefined,notes:orderNotes,discount:Number(quoteDiscount||0),items:orderItems.map(i=>({productId:i.productId||undefined,description:i.description,kind:i.kind,eye:i.eye||undefined,quantity:Number(i.quantity),unitPrice:Number(i.unitPrice||0)}))})});const d=await r.json().catch(()=>null);if(!r.ok||!d?.id){const reason=d?.detail||d?.error||"Não foi possível criar o pedido.";const reference=d?.requestId?" Código de atendimento: "+d.requestId:"";setMsg(reason+reference);return}setMsg("Pedido #"+d.number+" criado e enviado para Aguardando laboratório.");await load();setStage("LABORATORIO");setOpen(true)}catch(error){console.error("[atendimento] saveOrder failed",error);setMsg("Não foi possível criar o pedido. Verifique a conexão e tente novamente.")}};
 const saveOrderDueDate=async(o:Order)=>{const raw=orderDueDates[o.id]??(o.dueDate?new Date(o.dueDate).toISOString().slice(0,10):"");if(!raw){setMsg("Informe a data prevista de entrega.");return}try{const r=await fetch("/api/orders/"+o.id+"/status",{method:"PATCH",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",body:JSON.stringify({dueDate:raw})});const d=await r.json().catch(()=>null);if(!r.ok){setMsg(d?.detail||d?.error||"Não foi possível alterar a data de entrega.");return}setMsg("Data prevista do pedido #"+o.number+" atualizada.");setOrderDueDates(prev=>({...prev,[o.id]:raw}));await load()}catch(error){console.error("[atendimento] update due date failed",error);setMsg("Não foi possível salvar a nova data de entrega.")}};
 const applyBulkOrderStatus=async()=>{
  const selected=orders.filter((o:Order)=>selectedOrderIds[o.id]&&["PEDIDO","AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","PRONTO"].includes(o.status));
  if(!selected.length){setMsg("Marque ao menos um pedido para atualizar.");return}
  if(!bulkOrderStatus){setMsg("Escolha a nova situação no seletor geral.");return}
  const eligible=selected.filter((o:Order)=>o.status!==bulkOrderStatus&&orderStatusOptions.indexOf(bulkOrderStatus)>orderStatusOptions.indexOf(o.status));
  if(!eligible.length){setMsg("Nenhum dos pedidos selecionados pode avançar para a situação escolhida.");return}
  setBulkUpdating(true);setMsg("");
  const failures:string[]=[];let updated=0;
  for(const o of eligible){
   try{
    const r=await fetch("/api/orders/"+o.id+"/status",{method:"PATCH",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",body:JSON.stringify({status:bulkOrderStatus,message:"Atualização em lote pelo Atendimento"})});
    const d=await r.json().catch(()=>null);
    if(!r.ok)failures.push("#"+o.number+": "+(d?.detail||d?.error||"não atualizado"));else updated++;
   }catch{failures.push("#"+o.number+": falha de conexão")}
  }
  setSelectedOrderIds({});
  await load();
  setBulkUpdating(false);
  setMsg(failures.length?updated+" pedido(s) atualizado(s). Falhas: "+failures.join("; "):updated+" pedido(s) atualizado(s) para "+labels[bulkOrderStatus]+".");
 };
 const orderStatusOptions=["PEDIDO","AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","PRONTO","ENTREGUE"];
 const printManualOS=async(quantity:number)=>{
  if(!Number.isInteger(quantity)||quantity<1||quantity>100){alert("Informe uma quantidade entre 1 e 100 O.S.");return}
  // Usa um iframe de impressão na própria página para não depender de pop-ups.
  const printFrame=document.createElement("iframe");
  printFrame.setAttribute("aria-hidden","true");
  printFrame.title="Impressão de ordens de serviço";
  Object.assign(printFrame.style,{position:"fixed",left:"-10000px",top:"0",width:"210mm",height:"297mm",border:"0",opacity:"0",pointerEvents:"none"});
  document.body.appendChild(printFrame);
  const printDocument=printFrame.contentDocument;
  const printWindow=printFrame.contentWindow;
  if(!printDocument||!printWindow){printFrame.remove();alert("Não foi possível preparar a impressão neste navegador.");return}
  try{
    const response=await fetch("/api/service-orders/next-number",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({quantity})});
    const data=await response.json();
    if(!response.ok) throw new Error(data.detail||data.error||"Não foi possível gerar a numeração das O.S.");
    const numbers=Array.isArray(data.numbers)?data.numbers:[data.number];
    const pages=numbers.map((number:number)=>{
      const osNumber=String(number).padStart(6,"0");
      return `<section class="sheet">
    <div class="top"><div><div class="brand">MB Óptica</div><div>Gestão inteligente</div></div><div class="title">ORDEM DE SERVIÇO — PREENCHIMENTO MANUAL<br><span style="font-size:10px">O.S. Nº ${osNumber}</span></div></div>
    <div class="box"><div class="head">Cliente</div><div class="grid"><div class="field"><b>Nome:</b></div><div class="field"><b>CPF/CNPJ:</b></div><div class="field"><b>Telefone:</b></div><div class="field wide"><b>Endereço:</b></div></div></div>
    <div class="box"><div class="head">Serviço / Pedido</div><div class="grid"><div class="field"><b>O.S. nº:</b> ${osNumber}</div><div class="field"><b>Data:</b></div><div class="field"><b>Entrega:</b></div><div class="field wide"><b>Laboratório:</b></div></div></div>
    <div class="box"><div class="head">Receita / Especificação óptica</div><div class="rx">
      <div class="eye"><h3>OD — OLHO DIREITO</h3><table><tr><th>ESF</th><th>CIL</th><th>AX</th><th>ADD</th><th>PRISMA</th><th>BASE</th><th>DNP</th><th>ALTURA</th></tr><tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr></table></div>
      <div class="eye"><h3>OE — OLHO ESQUERDO</h3><table><tr><th>ESF</th><th>CIL</th><th>AX</th><th>ADD</th><th>PRISMA</th><th>BASE</th><th>DNP</th><th>ALTURA</th></tr><tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr></table></div>
    </div><div class="grid" style="margin-top:7px"><div class="field"><b>DP Total:</b></div><div class="field"><b>Profissional:</b></div><div class="field"><b>Validade:</b></div></div></div>
    <div class="box products"><div class="head">Produtos / Montagem</div><div class="line">Armação / referência: </div><div class="line">Lente / material: </div><div class="line">Tratamentos: </div><div class="line">Montagem / observações: </div></div>
    <div class="box observations"><div class="head">Observações</div><div class="line"></div><div class="line"></div><div class="line"></div></div>
    <div class="sign"><div>Responsável / vendedor</div><div>Cliente — ciência e autorização</div></div>
    <div class="customer-copy">
      <div class="copy-cut">✂ ———————————————————————— VIA DO CLIENTE ————————————————————————</div>
      <div class="copy-heading"><strong>MB ÓPTICA</strong><strong>COMPROVANTE DE SERVIÇO · O.S. Nº ${osNumber}</strong></div>
      <div class="copy-grid">
        <div><b>Cliente:</b> ______________________________________________</div>
        <div><b>Data:</b> ____/____/________</div>
        <div><b>Telefone:</b> ______________________________</div>
        <div><b>Previsão de entrega:</b> ____/____/________</div>
        <div class="copy-wide"><b>Serviço / produto:</b> _________________________________________________________________</div>
        <div class="copy-wide"><b>Observações:</b> _______________________________________________________________________</div>
      </div>
      <div class="copy-footer">Apresente esta via para retirada do serviço. Guarde-a até a conclusão do atendimento.</div>
    </div>
    </section>`;
    }).join("");
    printDocument.open();
    printDocument.write(`<!doctype html><html><head><title>O.S. Manuais — MB Óptica</title><style>
    @page{size:A4 portrait;margin:0}
    *{box-sizing:border-box;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    html,body{margin:0!important;padding:0!important;width:210mm!important;min-width:210mm!important;font-family:Arial,sans-serif;color:#111;font-size:9pt}
    body{display:block!important}
    .sheet{display:flex!important;flex-direction:column!important;position:relative;width:210mm!important;height:297mm!important;min-height:297mm!important;max-height:297mm!important;padding:12mm!important;margin:0!important;overflow:hidden!important;box-sizing:border-box!important;gap:8px!important;break-inside:avoid!important;page-break-inside:avoid!important}
    .sheet+.sheet{break-before:page!important;page-break-before:always!important}
    .top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:2px;min-height:22mm}.brand{font-size:23px;font-weight:700}.title{font-size:16px;font-weight:700;line-height:1.5}
    .box{border:1px solid #777;padding:10px;margin:0;break-inside:avoid;page-break-inside:avoid}.head{font-size:11px;font-weight:700;text-transform:uppercase;margin-bottom:8px}
    .grid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:9px}.field{border-bottom:1px solid #777;min-height:30px;padding:5px;font-size:10px}.wide{grid-column:1/-1}
    .rx{display:grid;grid-template-columns:1fr 1fr;gap:8px}.eye{border:1px solid #777;padding:9px}.eye h3{text-align:center;margin:0 0 8px;font-size:12px}
    table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #999;text-align:center}th{font-size:8px;padding:7px 3px;height:25px}td{height:38px;padding:7px 3px;font-size:10px}.line{height:34px;border-bottom:1px solid #777}
    .sign{display:grid;grid-template-columns:1fr 1fr;gap:35px;margin-top:auto;padding-top:24px;padding-bottom:6px}.sign div{border-top:1px solid #555;text-align:center;padding-top:7px;min-height:20mm;font-size:10px}
    .box.products,.box.observations{flex:1;min-height:25mm}.box.products .line{height:30px}.box.observations .line{height:27px}
    .sign{margin-top:6px;padding-top:12px;padding-bottom:0;min-height:15mm}.sign div{min-height:13mm}
    .customer-copy{margin-top:auto;min-height:39mm;border-top:1px dashed #333;padding-top:3mm;display:flex;flex-direction:column;gap:5px;break-inside:avoid;page-break-inside:avoid}
    .copy-cut{text-align:center;font-size:8px;letter-spacing:.3px;color:#333}
    .copy-heading{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #555;padding-bottom:4px;font-size:10px}
    .copy-heading strong:first-child{font-size:14px}
    .copy-grid{display:grid;grid-template-columns:1fr 1fr;gap:5px 12px;font-size:9px}
    .copy-grid>div{min-height:17px;border-bottom:1px solid #999;padding:2px 0}
    .copy-wide{grid-column:1/-1}
    .copy-footer{font-size:8px;text-align:center;margin-top:auto}
    @media screen{body{width:210mm;margin:12px auto!important}.sheet{outline:1px solid #ddd;margin:0 auto 12px!important}}
    @media print{html,body{width:210mm!important;margin:0!important;padding:0!important}.sheet{margin:0!important}.sheet+.sheet{break-before:page!important;page-break-before:always!important}}
    </style></head><body>${pages}</body></html>`);
    printDocument.close();
    printWindow.focus();
    printWindow.print();
    printWindow.onafterprint=()=>printFrame.remove();
    window.setTimeout(()=>{if(printFrame.isConnected)printFrame.remove()},120000);
  }catch(error){printFrame.remove();alert(error instanceof Error?error.message:"Não foi possível gerar as O.S. manuais.")}
 }; const updateItem=(setter:any,items:any[],i:number,p:any)=>{const n=[...items];n[i]=p;setter(n)};
 const productField=(items:any,setter:any,i:number)=><label>Produto<input value={items[i].description} placeholder="Pesquisar código ou descrição..." onChange={e=>updateItem(setter,items,i,{...items[i],productId:"",description:e.target.value})}/>{items[i].description&&!items[i].productId&&matches(items[i].description).map(p=><button type="button" key={p.id} className="workflow-suggestion" onClick={()=>updateItem(setter,items,i,{...items[i],productId:p.id,description:p.description,unitPrice:String(p.salePrice)})}>{p.code} — {p.description} · {money(p.salePrice)}</button>)}</label>;

 return <section className="page">
  <div className="page-heading"><div><span className="eyebrow">ÓPTICA</span><h1>Atendimento</h1><p>Receita → orçamento → pedido → laboratório em uma única tela.</p></div><div style={{display:"flex",gap:8,alignItems:"center"}}><button type="button" className="secondary" onClick={()=>{setManualOSQuantity("1");setManualOSOpen(true)}}>▣ Imprimir O.S. manual</button><button type="button" className="secondary" onClick={load}>↻ Atualizar</button></div></div>
  {manualOSOpen&&<div className="panel" style={{position:"fixed",inset:"0",zIndex:50,background:"rgba(0,0,0,.35)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
   <div className="panel" style={{width:"min(440px,100%)",padding:22,background:"var(--surface)",boxShadow:"0 20px 60px rgba(0,0,0,.25)"}}>
    <div className="panel-heading" style={{padding:0,marginBottom:16}}><div><span className="eyebrow">IMPRESSÃO</span><h2>O.S. manuais sequenciais</h2><p>O sistema reservará uma numeração diferente para cada O.S.</p></div><button type="button" className="secondary" onClick={()=>setManualOSOpen(false)}>Fechar</button></div>
    <label style={{display:"block"}}>Quantidade de O.S.
      <input autoFocus type="number" min="1" max="100" step="1" value={manualOSQuantity} onChange={e=>setManualOSQuantity(e.target.value)} />
    </label>
    <div className="panel" style={{marginTop:12,padding:12,background:"var(--surface-soft)"}}><b>Exemplo</b><div style={{marginTop:5,color:"var(--muted)"}}>Se forem 5 O.S., serão impressas em sequência: 000125, 000126, 000127, 000128 e 000129.</div></div>
    <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:16}}><button type="button" className="secondary" onClick={()=>setManualOSOpen(false)}>Cancelar</button><button type="button" className="primary" onClick={()=>{const q=Number(manualOSQuantity);if(!Number.isInteger(q)||q<1||q>100){alert("Informe uma quantidade entre 1 e 100 O.S.");return}setManualOSOpen(false);void printManualOS(q)}}>Imprimir O.S. sequenciais</button></div>
   </div>
  </div>}
  <div className="panel workflow-client"><label>Buscar cliente no cadastro<input value={query} onChange={e=>{setQuery(e.target.value);setCustomerId("");setMsg("")}} placeholder="Digite pelo menos 3 letras, nome ou CPF/CNPJ..." autoComplete="off"/>{!customerId&&query.trim().length>0&&query.trim().length<3&&<small className="workflow-search-hint">Digite mais {3-query.trim().length} caractere(s) para pesquisar no cadastro.</small>}{!customerId&&query.trim().length>=3&&<div className="workflow-suggestions-box">{customers.length?customers.slice(0,8).map(c=><button type="button" className="workflow-suggestion" key={c.id} onClick={()=>selectCustomer(c)}><strong>{c.name}</strong>{c.cpfCnpj?" — "+c.cpfCnpj:""}{c.phone?<small>{c.phone}</small>:null}</button>):<div className="workflow-search-empty">Nenhum cliente encontrado no cadastro.</div>}</div>}</label><div className="sales-total-box"><span>Cliente selecionado</span><strong>{customer?.name||"Nenhum"}</strong>{customer?.cpfCnpj&&<small>{customer.cpfCnpj}</small>}</div></div>
  <div className="workflow-tabs">{[["RECEITA","Receita","Cadastro OD/OE"],["ORCAMENTO","Orçamento","Itens e valores"],["PEDIDO","Pedido","Produção e entrega"],["LABORATORIO","Laboratório","Acompanhamento"]].map(x=><button type="button" key={x[0]} className={"workflow-tab "+(stage===x[0]?"active":"")} onClick={()=>{setStage(x[0]);setOpen(true)}}><b>{x[1]}</b><span>{x[2]}</span></button>)}</div>

  {stage==="RECEITA"&&<div className="panel workflow-panel"><button type="button" className="workflow-section-head" onClick={()=>setOpen(!open)}><span><b>Nova receita</b><small>Preenchimento suspenso como no PDV · OD primeiro, depois OE</small></span><strong>{open?"−":"+"}</strong></button>{open&&<div className="workflow-body sales-form">
   <div className="sales-form-grid"><label>Profissional<input value={rxProfessional} onChange={e=>setRxProfessional(e.target.value)}/></label><label>Validade<input type="date" min={todayISO} value={rx.validUntil} onChange={e=>setRx({...rx,validUntil:e.target.value})}/><small className="workflow-search-hint">A validade deve ser hoje ou uma data futura.</small></label><label>DNP Total<input value={rx.pdTotal} readOnly inputMode="decimal" aria-label="DNP total calculada automaticamente"/></label><div className="sales-total-box"><span>Cliente</span><strong>{customer?.name||"—"}</strong></div></div>
   <div className="workflow-eyes">{["od","oe"].map(side=><div className="panel workflow-eye" key={side}><h3>{side==="od"?"OD — OLHO DIREITO":"OE — OLHO ESQUERDO"}</h3><div className="sales-form-grid">{["Sphere","Cylinder","Axis","Add","Prism","Base","Dnp","Height"].map(k=>{const key=side+k;const lab:any={Sphere:"ESF",Cylinder:"CIL",Axis:"AX",Add:"ADD",Prism:"PRISMA",Base:"BASE",Dnp:"DNP",Height:"ALTURA"};return <label key={key}>{lab[k]}<input value={rx[key]} onChange={e=>updateRxField(key,e.target.value)}/></label>})}</div></div>)}</div>
   <label className="sales-wide">Observações<textarea rows={3} value={rx.notes} onChange={e=>setRx({...rx,notes:e.target.value})}/></label><div className="sales-actions"><button type="button" className="primary" disabled={!customerId} onClick={saveRx}>{selectedPrescriptionId?"Usar receita carregada e seguir →":"Salvar receita e seguir →"}</button></div>
  </div>}</div>}

  {stage==="ORCAMENTO"&&<div className="panel workflow-panel"><button type="button" className="workflow-section-head" onClick={()=>setOpen(!open)}><span><b>Novo orçamento</b><small>Itens múltiplos, condições comerciais e total</small></span><strong>{open?"−":"+"}</strong></button>{open&&<div className="workflow-body sales-form">
   <div className="sales-form-grid"><label>Receita<select value={quoteRx} onChange={e=>setQuoteRx(e.target.value)} disabled={!customerId}><option value="">Sem receita</option>{customerRx.map(r=><option key={r.id} value={r.id}>{dateBR(r.date)} · {r.professional||"Profissional"}</option>)}</select></label><label>Pagamento<select value={quotePayment} onChange={e=>setQuotePayment(e.target.value)}><option value="">A combinar</option><option>PIX</option><option>DINHEIRO</option><option>DÉBITO</option><option>CRÉDITO</option><option>PARCELADO</option><option>CREDIÁRIO</option></select></label><label>Entrada<input type="number" min="0" step="0.01" value={quoteEntry} onChange={e=>setQuoteEntry(e.target.value)}/></label><div className="sales-total-box"><span>Total</span><strong>{money(total)}</strong></div></div>
   <div className="workflow-items"><div className="workflow-items-head"><b>Itens</b><button type="button" className="secondary" onClick={()=>setQuoteItems([...quoteItems,newItem()])}>+ Item</button></div>{quoteItems.map((i,idx)=><div className="workflow-item" key={idx}>{productField(quoteItems,setQuoteItems,idx)}<label>Tipo<select value={i.kind} onChange={e=>{const n=[...quoteItems];n[idx].kind=e.target.value;setQuoteItems(n)}}><option>LENTE</option><option>ARMAÇÃO</option><option>TRATAMENTO</option><option>SERVIÇO</option></select></label><label>Qtd.<input type="number" min="1" value={i.quantity} onChange={e=>{const n=[...quoteItems];n[idx].quantity=e.target.value;setQuoteItems(n)}}/></label><label>Unitário<input type="number" min="0" step="0.01" value={i.unitPrice} onChange={e=>{const n=[...quoteItems];n[idx].unitPrice=e.target.value;setQuoteItems(n)}}/></label><button type="button" className="secondary" onClick={()=>setQuoteItems(quoteItems.length===1?quoteItems:quoteItems.filter((_,x)=>x!==idx))}>×</button></div>)}</div>
   <div className="workflow-commercial"><label>Desconto<input type="number" min="0" value={quoteDiscount} onChange={e=>setQuoteDiscount(e.target.value)}/></label><label>Acréscimo<input type="number" min="0" value={quoteSurcharge} onChange={e=>setQuoteSurcharge(e.target.value)}/></label><label>Observações<textarea rows={2} value={quoteNotes} onChange={e=>setQuoteNotes(e.target.value)}/></label></div><div className="sales-actions"><button type="button" className="primary" disabled={!customerId} onClick={saveQuote}>Criar orçamento e seguir →</button></div>
  </div>}</div>}

  {stage==="PEDIDO"&&<div className="panel workflow-panel"><button type="button" className="workflow-section-head" onClick={()=>setOpen(!open)}><span><b>Novo pedido óptico</b><small>Receita, laboratório, prazo e vários produtos no mesmo pedido</small></span><strong>{open?"−":"+"}</strong></button>{open&&<div className="workflow-body sales-form">
   <div className="sales-form-grid"><label>Receita<select value={orderRx} onChange={e=>setOrderRx(e.target.value)} disabled={!customerId}><option value="">Sem receita</option>{customerRx.map(r=><option key={r.id} value={r.id}>{dateBR(r.date)} · {r.professional||"Profissional"}</option>)}</select></label><label>Laboratório<select value={laboratory} onChange={e=>setLaboratory(e.target.value)}><option value="">Selecione um fornecedor cadastrado</option>{suppliers.map((supplier:any)=><option key={supplier.id} value={supplier.name}>{supplier.name}</option>)}</select>{supplierLoadError?<small className="field-hint">{supplierLoadError}</small>:suppliers.length===0?<small className="field-hint">Nenhum fornecedor ativo cadastrado. Cadastre em Fornecedores para selecioná-lo aqui.</small>:<small className="field-hint">Selecione o laboratório parceiro responsável por este pedido.</small>}</label><label>Prazo<input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label><div className="sales-total-box"><span>Total com desconto</span><strong>{money(orderTotal)}</strong><small>Subtotal: {money(ototal)} · Desconto: {money(quoteDiscount)}</small></div></div>
   <div className="workflow-items"><div className="workflow-items-head"><b>Produtos</b><button type="button" className="secondary" onClick={()=>setOrderItems([...orderItems,newItem()])}>+ Produto</button></div>{orderItems.map((i,idx)=><div className="workflow-item" key={idx}>{productField(orderItems,setOrderItems,idx)}<label>Tipo<select value={i.kind} onChange={e=>{const n=[...orderItems];n[idx].kind=e.target.value;setOrderItems(n)}}><option>LENTE</option><option>ARMAÇÃO</option><option>TRATAMENTO</option><option>SERVIÇO</option><option>OUTRO</option></select></label><label>Olho<select value={i.eye} onChange={e=>{const n=[...orderItems];n[idx].eye=e.target.value;setOrderItems(n)}}><option value="">Ambos</option><option>OD</option><option>OE</option></select></label><label>Qtd.<input type="number" min="1" value={i.quantity} onChange={e=>{const n=[...orderItems];n[idx].quantity=e.target.value;setOrderItems(n)}}/></label><label>Unitário<input type="number" min="0" step="0.01" value={i.unitPrice} onChange={e=>{const n=[...orderItems];n[idx].unitPrice=e.target.value;setOrderItems(n)}}/></label><button type="button" className="secondary" onClick={()=>setOrderItems(orderItems.length===1?orderItems:orderItems.filter((_,x)=>x!==idx))}>×</button></div>)}</div>
   <label className="sales-wide">Observações / laboratório<textarea rows={3} value={orderNotes} onChange={e=>setOrderNotes(e.target.value)}/></label><div className="sales-actions"><button type="button" className="primary" disabled={!customerId} onClick={saveOrder}>Criar pedido e abrir laboratório →</button></div>
  </div>}</div>}

  {stage==="LABORATORIO"&&<div className="panel workflow-panel"><button type="button" className="workflow-section-head" onClick={()=>setOpen(!open)}><span><b>Fluxo do laboratório</b><small>Envio → produção → recebimento → conferência → pronto</small></span><strong>{open?"−":"+"}</strong></button>{open&&<div className="workflow-body">{loading?<div>Carregando...</div>:<><div className="panel" style={{padding:14,marginBottom:14,display:"flex",gap:10,alignItems:"end",flexWrap:"wrap"}}><label style={{display:"grid",gap:5,flex:"1 1 240px"}}>Nova situação para os pedidos marcados<select value={bulkOrderStatus} onChange={e=>setBulkOrderStatus(e.target.value)}><option value="">Selecione a situação</option>{orderStatusOptions.map(status=><option key={status} value={status}>{labels[status]}</option>)}</select></label><button type="button" className="primary" disabled={bulkUpdating||!bulkOrderStatus||!Object.values(selectedOrderIds).some(Boolean)} onClick={applyBulkOrderStatus}>{bulkUpdating?"Atualizando...":"Aplicar aos selecionados"}</button><span style={{fontSize:12,color:"var(--muted)"}}>{orders.filter((o:Order)=>selectedOrderIds[o.id]).length} pedido(s) marcado(s)</span></div>{orders.filter(o=>["PEDIDO","AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","PRONTO"].includes(o.status)).map(o=><div className="workflow-order" key={o.id}><div style={{display:"flex",gap:10,alignItems:"flex-start"}}><input type="checkbox" aria-label={"Selecionar pedido #"+o.number} checked={!!selectedOrderIds[o.id]} onChange={e=>setSelectedOrderIds(prev=>({...prev,[o.id]:e.target.checked}))} style={{width:18,height:18,marginTop:5}}/><div><span className="eyebrow">PEDIDO #{o.number}</span><h3>{o.customer?.name||"Cliente"}</h3><p>{o.laboratory||"—"} · Entrega {dateBR(o.dueDate)} · {money(o.total)}</p><div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginTop:8}}><label style={{display:"flex",gap:6,alignItems:"center",fontSize:12}}>Alterar data de entrega<input aria-label={"Nova data de entrega do pedido #"+o.number} type="date" value={orderDueDates[o.id]??(o.dueDate?new Date(o.dueDate).toISOString().slice(0,10):"")} onChange={e=>setOrderDueDates(prev=>({...prev,[o.id]:e.target.value}))} style={{maxWidth:170}}/></label><button type="button" className="secondary" onClick={()=>saveOrderDueDate(o)}>Salvar data</button></div></div></div><div className="workflow-order-side"><StatusBadge status={o.status}/></div></div>)}{!orders.filter(o=>["PEDIDO","AGUARDANDO_LABORATORIO","EM_PRODUCAO","RECEBIDO","CONFERENCIA","PRONTO"].includes(o.status)).length&&<div style={{padding:20,textAlign:"center",color:"var(--muted)"}}>Nenhum pedido em produção.</div>}</>}</div>}</div>}
 </section>

}
