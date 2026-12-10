"use client";

import {useEffect,useMemo,useState} from "react";
import {useRealtimeRefresh} from "@/lib/use-realtime-refresh";

const checksumEan13=(base:string)=>{const digits=base.slice(0,12).split("").map(Number);const sum=digits.reduce((a,d,i)=>a+d*(i%2===0?1:3),0);return String((10-(sum%10))%10)};
const makeInternalBarcode=()=>{const base="20"+String(Date.now()%10000000000).padStart(10,"0");return base+checksumEan13(base)};
const makeInternalCode=()=>{const stamp=new Date().toISOString().replace(/\D/g,"").slice(0,14);return "P-"+stamp+"-"+String(Math.floor(Math.random()*1000)).padStart(3,"0")};
const money=(v:any)=>Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const makeEmpty=()=>({code:makeInternalCode(),barcode:makeInternalBarcode(),description:"",unit:"UN",cost:"0",salePrice:"0",minimumStock:"0",initialStock:"0",stockControlled:true,
 categoryId:"",supplierId:"",ncm:"",cest:"",cfop:"",origin:"0",taxCode:"",photoData:"",publishedOnSite:false,siteCollectionSlug:"",siteFeatured:false,siteSortOrder:"0",siteDescription:"",sitePrice:"",
 brand:"",model:"",color:"",frameSize:"",lensWidth:"",bridgeWidth:"",templeLength:"",material:"",frameShape:""});

const code39:any={
 "0":"101001101101","1":"110100101011","2":"101100101011","3":"110110010101","4":"101001101011",
 "5":"110100110101","6":"101100110101","7":"101001011011","8":"110100101101","9":"101100101101",
 A:"110101001011",B:"101101001011",C:"110110100101",D:"101011001011",E:"110101100101",F:"101101100101",
 G:"101010011011",H:"110101001101",I:"101101001101",J:"101011001101",K:"110101010011",L:"101101010011",
 M:"110110101001",N:"101011010011",O:"110101101001",P:"101101101001",Q:"101010110011",R:"110101011001",
 S:"101101011001",T:"101011011001",U:"110010101011",V:"100110101011",W:"110011010101",X:"100101101011",
 Y:"110010110101",Z:"100110110101","-":"100101011011",".":"110010101101"," ":"100110101101",
 "$":"100100100101","/":"100100101001","+":"100101001001","%":"101001001001"
};
const barcodeSvg=(value:string)=>{
 const raw=(value||"").toUpperCase().replace(/[^0-9A-Z\-\. \$\/\+%]/g,"");
 const data="*"+(raw||"PROD")+"*";
 let x=0;
 const bars:string[]=[];
 for(const ch of data){
  const pattern=ch==="*"?"100101101101":code39[ch]||code39["0"];
  for(const bit of pattern){if(bit==="1")bars.push("<rect x='"+x+"' y='0' width='1.5' height='38'/>");x+=1.5;}
  x+=1.5;
 }
 const width=Math.max(120,x);
 return "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 "+width+" 46' preserveAspectRatio='none'><g fill='#000'>"+bars.join("")+"</g><text x='"+(width/2)+"' y='45' text-anchor='middle' font-family='Arial' font-size='7'>"+raw+"</text></svg>";
};

const compressPhoto=(file:File)=>new Promise<string>((resolve,reject)=>{
 const reader=new FileReader();
 reader.onload=()=>{const img=new Image();img.onload=()=>{const max=1200;const scale=Math.min(1,max/Math.max(img.width,img.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));const ctx=canvas.getContext("2d");if(!ctx){reject(new Error("Não foi possível preparar a foto."));return;}ctx.drawImage(img,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL("image/jpeg",0.82));};img.onerror=()=>reject(new Error("Não foi possível ler a imagem."));img.src=String(reader.result)};reader.onerror=()=>reject(new Error("Não foi possível carregar a imagem."));reader.readAsDataURL(file);
});
function printLabels(p:any,quantity:number){
 const count=Math.max(1,Math.min(100,quantity||1));
 const esc=(v:any)=>String(v??"").replace(/[&<>"]/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[x]!));
 const value=p.barcode||p.code;
 const labels=Array.from({length:count},()=>`
  <div class="label">
   <div class="top"><b>${esc(p.brand||"MB ÓPTICA")}</b><span>${esc(p.frameSize||"")}</span></div>
   <div class="middle"><span>${esc(p.model||p.description)}</span><b>${esc(Number(p.salePrice||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}))}</b></div>
   <div class="bar">${barcodeSvg(value)}</div>
  </div>`).join("");
 const win=window.open("","_blank","width=500,height=700");
 if(!win){alert("Permita pop-ups para imprimir as etiquetas.");return;}
 win.document.write(`<!doctype html><html><head><title>Etiquetas - ${esc(p.description)}</title><style>
 @page{size:95mm 12mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
 .label{width:95mm;height:12mm;padding:1mm 2mm;page-break-after:always;overflow:hidden;font-family:Arial,sans-serif}
 .top,.middle{display:flex;justify-content:space-between;align-items:center;white-space:nowrap;overflow:hidden}
 .top{font-size:7px;height:2.4mm}.middle{font-size:6.5px;height:2.5mm}.middle span{max-width:67mm;overflow:hidden;text-overflow:ellipsis}
 .bar{height:5.7mm;width:100%;overflow:hidden}.bar svg{width:100%;height:100%}
 @media print{.label:last-child{page-break-after:auto}}
 </style></head><body>${labels}<script>window.onload=()=>{window.focus();window.print()}</script></body></html>`);
 win.document.close();
}

function printInventorySheet(products:any[]){
 const esc=(value:any)=>String(value??"").replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]!));
 const rows=products.map((p:any)=>`<tr>
  <td>${esc(p.code)}</td><td>${esc(p.legacyIntegration?.sourceCode||"")}</td><td>${esc(p.description)}</td><td>${esc(p.brand)}</td><td>${esc(p.model)}</td>
  <td>${esc(p.color)}</td><td>${esc(p.frameSize)}</td><td>${esc(p.material)}</td><td>${esc(p.frameShape)}</td>
  <td class="number">${Number(p.stock||0).toLocaleString("pt-BR")}</td><td class="write"></td><td class="write"></td>
 </tr>`).join("");
 const blankRows=Array.from({length:12},()=>"<tr class='blank'><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>").join("");
 const win=window.open("","_blank","width=1200,height=850");
 if(!win){alert("Permita pop-ups para gerar a ficha de balanço.");return;}
 win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Balanço de estoque - MB Óptica</title><style>
 @page{size:A4 landscape;margin:8mm}*{box-sizing:border-box}body{font:9px Arial,sans-serif;color:#222;margin:0}
 h1{font-size:17px;margin:0 0 3px}p{margin:3px 0 8px;color:#555}
 .meta{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:12px;margin:9px 0}
 .line{border-bottom:1px solid #777;min-height:17px;padding:2px 0}
 table{width:100%;border-collapse:collapse;table-layout:fixed}
 th,td{border:1px solid #777;padding:4px 3px;height:23px;vertical-align:middle;overflow-wrap:anywhere}
 th{background:#eee;text-align:left;font-size:8px}
 td.write{background:linear-gradient(to bottom,transparent 85%,#aaa 86%,transparent 90%)}
 td.number{text-align:right}.blank td{height:28px}
 .foot{margin-top:7px;display:flex;justify-content:space-between;color:#555}
 .note{font-size:8px;color:#555;margin-top:5px}
 @media print{thead{display:table-header-group}tr{break-inside:avoid}}
 </style></head><body>
 <h1>MB ÓPTICA · FICHA DE BALANÇO DE ESTOQUE</h1>
 <p>Conferência física. Preencha os campos em branco para completar o cadastro ou registrar divergências. Esta ficha não altera o estoque do sistema.</p>
 <div class="meta"><div>Data da contagem:<div class="line"></div></div><div>Responsável:<div class="line"></div></div><div>Setor / localização:<div class="line"></div></div><div>Conferente:<div class="line"></div></div></div>
 <table><thead><tr>
 <th style="width:6%">Código MB</th><th style="width:7%">Código BeepStart</th><th style="width:14%">Produto / descrição</th><th style="width:7%">Marca</th><th style="width:8%">Modelo</th><th style="width:7%">Cor</th><th style="width:7%">Tamanho</th><th style="width:7%">Material</th><th style="width:7%">Formato</th><th style="width:7%">Qtd. sistema</th><th style="width:7%">Qtd. física</th><th style="width:16%">Observações</th></tr></thead><tbody>${rows}${blankRows}</tbody></table>
 <div class="note">Linhas vazias: use para produtos não cadastrados. Informe descrição, marca, modelo, cor, tamanho, material, formato, código de origem e quantidade encontrada. Após a conferência, cadastre ou atualize os produtos no MB Gestão e autorize os ajustes de estoque separadamente.</div>
 <div class="foot"><span>Produtos relacionados: ${products.length}</span><span>Assinatura do responsável: __________________________________________</span></div>
 <script>window.onload=()=>{window.focus();window.print()}</script></body></html>`);
 win.document.close();
}

function parseFiscalCsv(text:string){
 const source=text.replace(/^\uFEFF/,"");
 const firstLine=source.split(/\r?\n/,1)[0]??"";
 const counts:{[key:string]:number}={";":0,",":0,"\t":0};
 let inQuotes=false;
 for(let i=0;i<firstLine.length;i++){
  const ch=firstLine[i];
  if(ch==='"'&&firstLine[i+1]==='"'){i++;continue;}
  if(ch==='"'){inQuotes=!inQuotes;continue;}
  if(!inQuotes&&Object.prototype.hasOwnProperty.call(counts,ch))counts[ch]++;
 }
 const delimiter=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0]?.[1]
  ?Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][0]
  :";";
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(quoted){
   if(ch==='"'&&source[i+1]==='"'){cell+='"';i++;}
   else if(ch==='"')quoted=false;
   else cell+=ch;
  }else if(ch==='"')quoted=true;
  else if(ch===delimiter){row.push(cell.trim());cell="";}
  else if(ch==="\n"){row.push(cell.trim());rows.push(row);row=[];cell="";}
  else if(ch!=="\r")cell+=ch;
 }
 if(cell.length||row.length){row.push(cell.trim());rows.push(row);}
 if(rows.length<2)throw new Error("A planilha está vazia ou sem linhas de produtos.");
 const normalizeHeader=(value:string)=>{
  const key=value.replace(/^\uFEFF/,"").trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[ _-]+/g,"");
  if(["id","idproduto","identificador","productid"].includes(key))return "id";
  if(["codigo","codigoproduto"].includes(key))return "code";
  if(["descricao","descricaoproduto"].includes(key))return "description";
  if(["codigotributario","cst","csosn"].includes(key))return "taxCode";
  return key;
 };
 const headers=rows[0].map(normalizeHeader);
 if(!headers.includes("id")){
  const received=rows[0].map(x=>x.trim()).filter(Boolean).join(", ");
  throw new Error("Cabeçalho incompatível: não encontrei a coluna id. Cabeçalhos identificados: "+(received||"(vazio)")+". Exporte novamente o CSV pelo botão Exportar planilha fiscal (CSV) do MB Gestão e não altere a primeira linha.");
 }
 return rows.slice(1).filter(r=>r.some(v=>v.trim()!=="")).map((r,i)=>{
  const o:Record<string,string>={};
  headers.forEach((h,j)=>o[h]=(r[j]??"").trim());
  if(!o.id)throw new Error(`Linha ${i+2}: identificador do produto vazio. Preserve a coluna id do modelo exportado pelo MB Gestão.`);
  return {id:o.id,ncm:o.ncm,cest:o.cest,cfop:o.cfop,origin:o.origin,taxCode:o.taxCode};
 });
}
function csvCell(value:unknown){const s=String(value??"");return /[",;\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
export default function Produtos(){
 const [rows,setRows]=useState<any[]>([]),[selectedIds,setSelectedIds]=useState<string[]>([]),[bulkBusy,setBulkBusy]=useState(false),[cats,setCats]=useState<any[]>([]),[suppliers,setSuppliers]=useState<any[]>([]),[siteCollections,setSiteCollections]=useState<any[]>([]),[categoryBootstrapTried,setCategoryBootstrapTried]=useState(false),[fiscalDiag,setFiscalDiag]=useState<any>(null),[fiscalDiagLoading,setFiscalDiagLoading]=useState(false),[fiscalImportBusy,setFiscalImportBusy]=useState(false);
 const [form,setForm]=useState<any>(makeEmpty()),[selected,setSelected]=useState<any>(null),[open,setOpen]=useState(false),[formTab,setFormTab]=useState("cadastro"),[search,setSearch]=useState(""),[categoryFilter,setCategoryFilter]=useState(""),[stockFilter,setStockFilter]=useState("TODOS"),[msg,setMsg]=useState(""),[labelQty,setLabelQty]=useState(1),[labelProduct,setLabelProduct]=useState<any>(null),[labelCatalogOpen,setLabelCatalogOpen]=useState(false),[labelSearch,setLabelSearch]=useState(""),[reconciling,setReconciling]=useState(false),[linkingSupplierId,setLinkingSupplierId]=useState(""),[linkProductId,setLinkProductId]=useState(""),[linkBusy,setLinkBusy]=useState(false),[stockOpen,setStockOpen]=useState(false),[stockTab,setStockTab]=useState<"entry"|"exit"|"adjustment"|"devolution"|"inventory"|"movements">("entry"),[stockForm,setStockForm]=useState<any>({productId:"",quantity:"",cost:"",code:"",expiresAt:"",reason:"",entry:""}),[inventory,setInventory]=useState<Record<string,string>>({}),[movements,setMovements]=useState<any[]>([]),[stockBusy,setStockBusy]=useState(false);

 const load=async()=>{
  try{
   const [p,c,s,m]=await Promise.all([
    fetch("/api/products",{cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d?.error||"Não foi possível carregar os produtos.");return d}),fetch("/api/categories").then(r=>r.json()),fetch("/api/suppliers").then(r=>r.json()),fetch("/api/stock/movements",{cache:"no-store"}).then(r=>r.ok?r.json():[])
   ]);
   setRows(Array.isArray(p)?p:[]);setCats(Array.isArray(c)?c:[]);setSuppliers(Array.isArray(s)?s:[]);setMovements(Array.isArray(m)?m:[]);const siteR=await fetch("/api/site/collections",{cache:"no-store"});const siteD=await siteR.json().catch(()=>({}));setSiteCollections(Array.isArray(siteD?.collections)?siteD.collections:[]);
   if(Array.isArray(c)&&!categoryBootstrapTried){
    setCategoryBootstrapTried(true);
    const names=c.map((x:any)=>String(x.name||"").trim().toLocaleLowerCase("pt-BR"));
    const defaults=c.length===0?["Armações","Lentes","Lentes de contato","Tratamentos","Acessórios","Serviços","Solares","Outros"]:["Solares"];
    for(const name of defaults){if(!names.includes(name.toLocaleLowerCase("pt-BR"))){await fetch("/api/categories",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name})});}}
    const cc=await fetch("/api/categories").then(r=>r.json());if(Array.isArray(cc))setCats(cc);
   }
  }catch(e){setRows([]);setMsg(e instanceof Error?e.message:"Não foi possível carregar os produtos.");}
 };
 useEffect(()=>{if(!msg)return;const text=msg.trim();const lower=text.toLocaleLowerCase("pt-BR");const kind=/(não foi possível|falha|erro|inválid|indisponível|não encontrado)/i.test(text)?"error":/(sucesso|concluído|confirmado|registrad|carregada|preparando|reconcili|vinculado)/i.test(text)?"success":"info";window.dispatchEvent(new CustomEvent("mb:notice",{detail:{title:kind==="error"?"Atenção":kind==="success"?"Operação do MB Gestão":"Informação do MB Gestão",detail:text,kind}}));setMsg("");},[msg]);
 useEffect(()=>{load();if(typeof window!=="undefined"){const params=new URLSearchParams(window.location.search);if(params.get("tab")==="estoque")setStockOpen(true);const productId=params.get("produto");if(productId){fetch("/api/products/"+encodeURIComponent(productId),{cache:"no-store"}).then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error||"Produto não encontrado.");edit(p);}).catch(e=>setMsg(e instanceof Error?e.message:"Não foi possível abrir o produto para edição."));}const supplierId=params.get("fornecedor");if(supplierId&&params.get("vincular")==="1"){setLinkingSupplierId(supplierId);setMsg("Selecione um produto já cadastrado para vincular ao fornecedor. Nenhum produto novo será criado.");}else if(supplierId){setForm({...makeEmpty(),supplierId});setFormTab("cadastro");setOpen(true);setMsg("Novo produto: o fornecedor do alerta foi pré-selecionado. Preencha os dados do produto e salve para criar o vínculo.");}}},[]);
 const defaultCategories=["Armações","Lentes","Tratamentos","Acessórios","Serviços","Solares","Outros"];
 const createDefaultCategories=async()=>{setMsg("");try{for(const name of defaultCategories){await fetch("/api/categories",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name})})}await load();setMsg("Categorias padrão criadas.");}catch(e){setMsg("Não foi possível criar as categorias padrão.")}};

 useRealtimeRefresh(load,20000);
 
 const exportFiscalTemplate=()=>{if(!fiscalDiag?.produtos?.length){setMsg("Atualize o diagnóstico fiscal antes de exportar.");return;}const header=["id","code","description","ncm","cest","cfop","origin","taxCode"];const lines=[header,...fiscalDiag.produtos.map((p:any)=>header.map(k=>p[k]??""))].map(r=>r.map(csvCell).join(";"));const blob=new Blob(["\uFEFF"+lines.join("\r\n")],{type:"text/csv;charset=utf-8;"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="mb-gestao-modelo-fiscal-simei.csv";a.click();URL.revokeObjectURL(url);setMsg("Modelo fiscal exportado. Preencha somente códigos conferidos em fonte oficial ou pelo contador; mantenha os demais campos vazios.");};
const importFiscalCsv=async(file?:File)=>{if(!file)return;setFiscalImportBusy(true);setMsg("");try{const signature=new Uint8Array(await file.slice(0,4).arrayBuffer());if(file.name.toLowerCase().endsWith(".xlsx")||(signature[0]===0x50&&signature[1]===0x4b)){throw new Error("O arquivo selecionado é Excel (.xlsx). Este importador aceita somente o CSV exportado pelo próprio MB Gestão. Abra o MB Gestão, clique em Exportar planilha fiscal (CSV), preencha esse arquivo e importe o CSV sem converter para .xlsx.");}if(!file.name.toLowerCase().endsWith(".csv")&&file.type!=="text/csv"){throw new Error("Formato não suportado. Selecione o arquivo CSV exportado pelo MB Gestão (.csv).");}const products=parseFiscalCsv(await file.text());if(!window.confirm(`Importar dados fiscais conferidos para ${products.length} produto(s)? Apenas campos preenchidos serão atualizados; campos vazios e demais dados operacionais serão preservados.`))return;const r=await fetch("/api/fiscal/produtos/lote",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({products})});const d=await r.json();if(!r.ok)throw new Error([d?.error,...(d?.details||[]).slice(0,8)].filter(Boolean).join("\n"));setMsg(d.message||"Importação fiscal concluída.");await loadFiscalDiagnostic();await load();}catch(e){setMsg(e instanceof Error?e.message:"Não foi possível importar a planilha fiscal.");}finally{setFiscalImportBusy(false);}};
const loadFiscalDiagnostic=async()=>{  setFiscalDiagLoading(true);setMsg("");  try{   const r=await fetch("/api/fiscal/produtos/diagnostico",{cache:"no-store"});   const d=await r.json();   if(!r.ok)throw new Error(d?.error||"Não foi possível diagnosticar os dados fiscais dos produtos.");   setFiscalDiag(d);  }catch(e){setMsg(e instanceof Error?e.message:"Não foi possível diagnosticar os dados fiscais dos produtos.");}  finally{setFiscalDiagLoading(false);} }; const submitStock=async(e:React.FormEvent)=>{
  e.preventDefault();setStockBusy(true);setMsg("");
  try{
   const r=await fetch("/api/stock/"+stockTab,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...stockForm,quantity:Number(stockForm.quantity),cost:stockForm.cost===""?undefined:Number(stockForm.cost),direction:stockTab==="exit"||stockTab==="adjustment"||stockTab==="devolution"?(stockTab==="exit"?"SAIDA":stockForm.reason?.startsWith("ENTRADA:")?"ENTRADA":"SAIDA"):undefined})});
   const d=await r.json();if(!r.ok)throw new Error(d?.error||"Não foi possível concluir a operação.");
   setMsg(stockTab==="entry"?"Entrada registrada com sucesso.":stockTab==="exit"?"Saída registrada com sucesso.":stockTab==="adjustment"?"Ajuste registrado com sucesso.":"Devolução registrada com sucesso.");setStockForm({productId:"",quantity:"",cost:"",code:"",expiresAt:"",reason:"",entry:""});await load();
  }catch(e){setMsg(e instanceof Error?e.message:"Não foi possível concluir a operação.");}finally{setStockBusy(false)}
};
const submitInventory=async()=>{
 const controlled=rows.filter(p=>p.stockControlled!==false);
 const items=controlled.map(p=>({productId:p.id,quantity:Number(inventory[p.id]??p.stock)}));
 const changed=items.filter(item=>{const product=controlled.find(p=>p.id===item.productId);return !Number.isFinite(item.quantity)||item.quantity<0||Math.abs(item.quantity-Number(product?.stock||0))>=0.0005;});
 if(items.some(item=>!Number.isFinite(item.quantity)||item.quantity<0)){setMsg("Há quantidade inválida na contagem. Revise os campos antes de continuar.");return;}
 if(!changed.length){setMsg("Contagem concluída: não há divergências em relação ao saldo do sistema. Nenhum ajuste foi lançado.");return;}
 if(!window.confirm("Foram encontradas divergências em "+changed.length+" produto(s). Confirmar o lançamento dos ajustes no estoque? Esta ação gera movimentações e atualiza o saldo oficial."))return;
 setStockBusy(true);setMsg("");
 try{const r=await fetch("/api/stock/inventory",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({items:changed,reason:"Inventário físico conferido e autorizado"})});const d=await r.json();if(!r.ok)throw new Error(d?.error||"Não foi possível concluir o inventário.");setMsg("Inventário concluído. "+changed.length+" divergência(s) encaminhada(s) para ajuste e registrada(s) no histórico.");setInventory({});await load();}
 catch(e){setMsg(e instanceof Error?e.message:"Não foi possível concluir o inventário.");}
 finally{setStockBusy(false);}
};
const openNewProduct=()=>{setSelected(null);setForm(makeEmpty());setFormTab("cadastro");setOpen(true)};
const publishToSite=async(p:any)=>{setMsg("");const action=p.publishedOnSite?"unpublish":"publish";if(action==="publish"&&!confirm("Publicar este produto no site MB Óptica?"))return;if(action==="unpublish"&&!confirm("Retirar este produto do site?"))return;try{const r=await fetch("/api/site/products/"+p.id,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d?.error||"Não foi possível sincronizar o produto com o site.");setMsg(action==="publish"?"Produto publicado no site com sucesso.":"Produto retirado do site com sucesso.");await load()}catch(e){setMsg(e instanceof Error?e.message:"Não foi possível sincronizar o produto com o site.");}};
const openStock=(tab:"entry"|"exit"|"adjustment"|"devolution"|"inventory"|"movements"="entry",productId="")=>{setStockTab(tab);setStockForm((x:any)=>({...x,productId}));setStockOpen(true)};
const reconcileBeepStart=async()=>{
  setReconciling(true);setMsg("");
  try{
   const r=await fetch("/api/migration/legacy/products-stock/reconcile",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
   const d=await r.json();
   if(!r.ok)throw new Error(d?.error||"Não foi possível reconciliar os produtos do BeepStart.");
   setMsg(d.message||"Reconciliação concluída.");
   await load();
  }catch(e){setMsg(e instanceof Error?e.message:"Não foi possível reconciliar os produtos do BeepStart.");}
  finally{setReconciling(false);}
 };

 const save=async(e:React.FormEvent)=>{
  e.preventDefault();setMsg("");
  const shouldPublish=Boolean(form.publishedOnSite);
  const wasPublished=Boolean(selected?.publishedOnSite);
  const payload={...form,cost:Number(form.cost),salePrice:Number(form.salePrice),minimumStock:Number(form.minimumStock),initialStock:selected?0:Number(form.initialStock||0),stockControlled:Boolean(form.stockControlled),photoData:form.photoData||null,
   categoryId:form.categoryId||null,supplierId:form.supplierId||null,siteCollectionSlug:form.siteCollectionSlug||null,siteFeatured:Boolean(form.siteFeatured),siteSortOrder:Number(form.siteSortOrder||0),siteDescription:form.siteDescription||null,sitePrice:form.sitePrice===""||form.sitePrice==null?null:Number(form.sitePrice),publishedOnSite:wasPublished,
   lensWidth:form.lensWidth?Number(form.lensWidth):null,bridgeWidth:form.bridgeWidth?Number(form.bridgeWidth):null,
   templeLength:form.templeLength?Number(form.templeLength):null
  };
  const r=await fetch(selected?"/api/products/"+selected.id:"/api/products",{method:selected?"PATCH":"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
  const d=await r.json();
  if(!r.ok){setMsg(d.error||"Erro ao salvar");return}
  const productId=d?.id||d?.product?.id;
  setOpen(false);setSelected(null);setForm(makeEmpty());await load();
  if(productId&&((shouldPublish&&!wasPublished)||(shouldPublish&&wasPublished)||(!shouldPublish&&wasPublished))){
   try{
    const action=shouldPublish?"publish":"unpublish";
    const sr=await fetch("/api/site/products/"+productId,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action})});
    const sd=await sr.json().catch(()=>({}));
    if(!sr.ok)throw new Error(sd?.error||"Falha na sincronização com o site.");
    setMsg(action==="publish"?"Produto salvo e publicado no site.":"Produto salvo e retirado do site.");
    await load();
   }catch(err){setMsg(err instanceof Error?err.message:"Produto salvo, mas a sincronização com o site falhou.")}
  }
 };

 const edit=(p:any)=>{
  setSelected(p);
  setForm({...makeEmpty(),...p,initialStock:"0",cost:String(p.cost??0),salePrice:String(p.salePrice??0),minimumStock:String(p.minimumStock??0),stockControlled:p.stockControlled!==false,
   categoryId:p.categoryId||"",supplierId:p.supplierId||"",photoData:p.photoData||"",publishedOnSite:Boolean(p.publishedOnSite),siteCollectionSlug:p.siteCollectionSlug||"",siteFeatured:Boolean(p.siteFeatured),siteSortOrder:String(p.siteSortOrder??0),siteDescription:p.siteDescription||"",sitePrice:p.sitePrice==null?"":String(p.sitePrice),lensWidth:p.lensWidth?String(p.lensWidth):"",bridgeWidth:p.bridgeWidth?String(p.bridgeWidth):"",templeLength:p.templeLength?String(p.templeLength):""});
  setOpen(true);
 };

 const filtered=useMemo(()=>rows.filter(p=>{const text=(p.code+" "+(p.legacyIntegration?.sourceCode||"")+" "+(p.barcode||"")+" "+p.description+" "+(p.brand||"")+" "+(p.model||"")+" "+(p.color||"")+" "+(p.frameSize||"")).toLowerCase();return text.includes(search.toLowerCase())&&(!categoryFilter||p.categoryId===categoryFilter)&&(stockFilter==="TODOS"||(stockFilter==="BAIXO"&&p.lowStock)||(stockFilter==="COM_BARRAS"&&!!p.barcode))}),[rows,search,categoryFilter,stockFilter]);
 const low=rows.filter(p=>p.lowStock).length;
 const frames=rows.filter(p=>/armação|oculos|óculos|frame/i.test((p.category?.name||"")+" "+(p.description||""))).length;
 const integrated=rows.filter(p=>p.integratedFromBeepStart).length;
  const allFilteredSelected=filtered.length>0&&filtered.every(p=>selectedIds.includes(p.id));
  const toggleFilteredSelection=(checked:boolean)=>setSelectedIds(current=>checked?Array.from(new Set([...current,...filtered.map(p=>p.id)])):current.filter(id=>!filtered.some(p=>p.id===id)));
  const runBulkAction=async(action:"archive"|"delete")=>{
   const selectedProducts=rows.filter(p=>selectedIds.includes(p.id));
   if(!selectedProducts.length){setMsg("Selecione pelo menos um produto.");return;}
   const actionLabel=action==="archive"?"arquivar":"excluir definitivamente quando não houver vínculos";
   if(!window.confirm(`Confirma ${actionLabel} ${selectedProducts.length} produto(s)? ${action==="archive"?"Os produtos sairão da lista ativa, mas o histórico será preservado.":"Produtos com estoque, movimentações, pedidos, orçamentos, vendas, integração BeepStart ou publicação serão protegidos e não serão excluídos."}`))return;
   setBulkBusy(true);setMsg("");
   try{
    const r=await fetch("/api/products/bulk",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ids:selectedIds,action})});
    const d=await r.json();if(!r.ok)throw new Error(d?.error||"Não foi possível processar os produtos selecionados.");
    const blockedItems=(d.results||[]).filter((x:any)=>x.status!=="success");
    const detail=blockedItems.slice(0,4).map((x:any)=>`${x.description||x.id}: ${x.reason||"não processado"}`).join(" | ");
    setMsg(`${action==="archive"?"Arquivamento":"Exclusão"} concluído: ${d.succeeded} processado(s), ${d.blocked} bloqueado(s).${detail? " Detalhes: "+detail:""}`);
    setSelectedIds([]);await load();
   }catch(e){setMsg(e instanceof Error?e.message:"Falha ao processar os produtos selecionados.");}
   finally{setBulkBusy(false);}
  };
 const set=(key:string,value:string|boolean)=>setForm((x:any)=>({...x,[key]:value}));

 return <section className="page">
  <div className="page-heading">
   <div><span className="eyebrow">CATÁLOGO E ESTOQUE</span><h1>Produtos e estoque</h1><p>Cadastros, saldos, identificação, fotos e operações de estoque em uma única aba.</p></div>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="secondary" onClick={()=>{setFiscalDiag(null);loadFiscalDiagnostic()}} disabled={fiscalDiagLoading}>{fiscalDiagLoading?"Analisando...":"✓ Diagnóstico fiscal"}</button><button className="secondary" onClick={()=>setLabelCatalogOpen(true)}>🏷 Etiquetas</button><button className="secondary" onClick={()=>openStock("entry")}>⚙ Operações de estoque</button><button className="primary" onClick={openNewProduct}>+ Adicionar produto</button></div>
  </div>

  

  {linkingSupplierId&&<div className="panel" style={{padding:18,marginBottom:12,border:"1px solid var(--brand)"}}><div className="panel-heading" style={{padding:0,marginBottom:12}}><div><span className="eyebrow">CORREÇÃO DE VÍNCULO</span><h2>Vincular produto existente</h2><p>Escolha um produto já cadastrado para associá-lo ao fornecedor. O cadastro e o estoque não serão recriados nem alterados.</p></div><button className="secondary" type="button" onClick={()=>{setLinkingSupplierId("");setLinkProductId("");}}>Cancelar</button></div><label style={{display:"grid",gap:6,maxWidth:720}}>Produto já cadastrado<select value={linkProductId} onChange={e=>setLinkProductId(e.target.value)}><option value="">Selecione um produto...</option>{rows.filter(p=>p.supplierId!==linkingSupplierId).map(p=><option key={p.id} value={p.id}>{p.code} — {p.description} {p.supplier?.name?`(fornecedor atual: ${p.supplier.name})`:"(sem fornecedor vinculado)"}</option>)}</select></label><div style={{display:"flex",gap:8,marginTop:12}}><button className="primary" type="button" disabled={!linkProductId||linkBusy} onClick={async()=>{const product=rows.find(p=>p.id===linkProductId);const supplier=suppliers.find(s=>s.id===linkingSupplierId);if(!product||!supplier)return;if(!window.confirm(`Vincular o produto "${product.description}" ao fornecedor "${supplier.name}"? O estoque e os dados do produto serão preservados.`))return;setLinkBusy(true);setMsg("");try{const r=await fetch(`/api/products/${product.id}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({supplierId:linkingSupplierId})});const d=await r.json();if(!r.ok)throw new Error(d?.error||"Não foi possível vincular o produto.");const verify=await fetch(`/api/products/${product.id}`,{cache:"no-store"});const saved=await verify.json();if(!verify.ok||saved.supplierId!==linkingSupplierId)throw new Error("O servidor não confirmou o vínculo. Atualize a página e confira o cadastro.");setMsg(`Vínculo confirmado: ${product.description} → ${supplier.name}. Nenhum produto novo foi criado.`);setLinkingSupplierId("");setLinkProductId("");await load();}catch(e){setMsg(e instanceof Error?e.message:"Falha ao vincular o produto.");}finally{setLinkBusy(false);}}}>{linkBusy?"Vinculando...":"Confirmar vínculo"}</button><span style={{alignSelf:"center",fontSize:12,color:"var(--muted)"}}>A alteração será gravada no banco e registrada na auditoria.</span></div></div>}

  <div className="stats" style={{marginBottom:12}}>
   <div className="stat-card"><b>{rows.length}</b><span>PRODUTOS ATIVOS</span></div>
   <div className="stat-card"><b>{frames}</b><span>ARMAÇÕES / ÓCULOS</span></div>
   <div className="stat-card"><b>{low}</b><span>ESTOQUE BAIXO</span></div>
   <div className="stat-card"><b>{rows.filter(p=>p.barcode).length}</b><span>COM CÓDIGO DE BARRAS</span></div><div className="stat-card"><b>{integrated}</b><span>INTEGRADOS DO BEEPSTART</span></div>
  </div>

  <div className="toolbar" style={{display:"grid",gridTemplateColumns:"minmax(260px,2fr) 1fr 1fr auto",gap:8}}>
   <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar código, barras, marca, modelo, cor, tamanho ou descrição..." />
   <select value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="">Todas as categorias</option>{cats.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
   <select value={stockFilter} onChange={e=>setStockFilter(e.target.value)}><option value="TODOS">Todos</option><option value="BAIXO">Estoque baixo</option><option value="COM_BARRAS">Com código de barras</option></select>
   <button className="secondary" onClick={()=>{setSearch("");setCategoryFilter("");setStockFilter("TODOS")}}>Limpar</button><button className="secondary" disabled={reconciling} onClick={reconcileBeepStart}>{reconciling?"Reconciliando...":"↻ Reconciliar BeepStart"}</button>
  </div>

  {fiscalDiag&&<div className="panel" style={{marginTop:12,border:"1px solid var(--line)"}}>   <div className="panel-heading" style={{padding:"14px 16px",margin:0,borderBottom:"1px solid var(--line)"}}>    <div><span className="eyebrow">FASE 7.4 · FISCAL</span><h2>Diagnóstico fiscal dos produtos</h2><p style={{margin:0,color:"var(--muted)"}}>Leitura dos dados fiscais já cadastrados. Este diagnóstico não altera o cadastro operacional.</p></div>    <button className="secondary" onClick={()=>setFiscalDiag(null)}>Fechar</button>   </div>   <div style={{padding:14}}>    <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginBottom:12}}><button type="button" className="secondary" onClick={exportFiscalTemplate} disabled={fiscalDiagLoading}>Exportar planilha fiscal (CSV)</button><label className="secondary" style={{display:"inline-flex",alignItems:"center",gap:8,padding:"8px 12px",border:"1px solid var(--line)",borderRadius:8,cursor:fiscalImportBusy?"wait":"pointer",opacity:fiscalImportBusy?0.65:1}}>{fiscalImportBusy?"Importando...":"Importar planilha fiscal validada"}<input type="file" accept=".csv,text/csv" disabled={fiscalImportBusy} onChange={e=>{const file=e.target.files?.[0];void importFiscalCsv(file);e.currentTarget.value="";}} style={{display:"none"}}/></label><span style={{fontSize:12,color:"var(--muted)"}}>Importação protegida: nenhum código é sugerido ou inventado pelo sistema.</span></div>    <div className="stats">     <div className="stat-card"><b>{fiscalDiag.total||0}</b><span>PRODUTOS ANALISADOS</span></div>     <div className="stat-card"><b>{fiscalDiag.ok||0}</b><span>FISCAIS OK</span></div>     <div className="stat-card"><b>{fiscalDiag.pendentes||0}</b><span>PENDENTES</span></div>     <div className="stat-card"><b>{fiscalDiag.bloqueantes||0}</b><span>BLOQUEANTES</span></div>    </div>    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginTop:12}}>     <div className="panel" style={{padding:14}}>      <b>Pendências encontradas</b>      <div style={{marginTop:10,fontSize:13,lineHeight:1.8}}>       <div>NCM ausente: <strong>{fiscalDiag.resumo?.semNcm||0}</strong></div>       <div>NCM inválido: <strong>{fiscalDiag.resumo?.ncmInvalido||0}</strong></div>       <div>CFOP ausente: <strong>{fiscalDiag.resumo?.semCfop||0}</strong></div>       <div>CFOP inválido: <strong>{fiscalDiag.resumo?.cfopInvalido||0}</strong></div>       <div>Origem fiscal ausente: <strong>{fiscalDiag.resumo?.semOrigem||0}</strong></div>       <div>Origem fiscal inválida: <strong>{fiscalDiag.resumo?.origemInvalida||0}</strong></div>       <div>Código tributário ausente: <strong>{fiscalDiag.resumo?.semCodigoTributario||0}</strong></div>       <div>CEST com formato inválido: <strong>{fiscalDiag.resumo?.cestInvalido||0}</strong></div>      </div>     </div>     <div className="panel" style={{padding:14}}>      <b>Critério do diagnóstico</b>      <p style={{fontSize:13,lineHeight:1.6,color:"var(--muted)",marginBottom:8}}>São considerados bloqueantes os campos fiscais essenciais ausentes ou em formato inválido. O CEST inválido é apresentado como pendência informativa nesta etapa.</p>      <button className="secondary" onClick={loadFiscalDiagnostic} disabled={fiscalDiagLoading}>{fiscalDiagLoading?"Atualizando...":"↻ Atualizar diagnóstico"}</button>     </div>    </div>    <div className="table" style={{marginTop:12}}>     <div className="row header"><span>Código</span><span>Produto</span><span>NCM</span><span>CFOP</span><span>Origem</span><span>Tributário</span><span>Situação</span></div>     {(fiscalDiag.produtos||[]).filter((p:any)=>p.status==="PENDENTE").map((p:any)=><div className="row" key={p.id}>      <strong>{p.code}</strong>      <span><b>{p.description}</b>{p.category?<small style={{display:"block",color:"var(--muted)"}}>{p.category}</small>:null}</span>      <span>{p.ncm||"—"}</span>      <span>{p.cfop||"—"}</span>      <span>{p.origin||"—"}</span>      <span>{p.taxCode||"—"}</span>      <span><strong style={{color:p.blocking?"#a33":"#a66"}}>{p.blocking?"BLOQUEANTE":"INFORMATIVA"}</strong><small style={{display:"block",color:"var(--muted)",marginTop:3}}>{p.issues.join(" · ")}</small></span>     </div>)}     {!(fiscalDiag.produtos||[]).some((p:any)=>p.status==="PENDENTE")&&<div style={{padding:22,textAlign:"center",color:"#147d70",fontWeight:700}}>Nenhuma pendência fiscal encontrada nos produtos ativos.</div>}    </div>   </div>  </div>}  {open&&<div style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(15,23,42,.48)",display:"flex",alignItems:"center",justifyContent:"center",padding:18}}>
   <div className="panel" style={{width:"min(1050px,100%)",maxHeight:"92vh",overflowY:"auto",padding:20,boxShadow:"0 24px 80px rgba(0,0,0,.22)"}}>
    <div className="panel-heading" style={{padding:0,marginBottom:14}}><div><span className="eyebrow">CADASTRO DE PRODUTO</span><h2>{selected?"Editar produto":"Novo produto"}</h2><p style={{margin:0,color:"var(--muted)"}}>Preenchimento por abas. O estoque existente não é alterado ao editar o cadastro.</p></div><button className="secondary" onClick={()=>setOpen(false)}>Fechar</button></div>
    <div style={{display:"flex",gap:6,flexWrap:"wrap",borderBottom:"1px solid var(--line)",paddingBottom:10,marginBottom:14}}>{[["cadastro","Cadastro"],["estoque","Estoque e preços"],["fiscal","Fiscal"],["publicacao","Publicação no site"],["foto","Foto"]].map(([id,label])=><button type="button" key={id} className={formTab===id?"primary":"secondary"} onClick={()=>setFormTab(id)}>{label}</button>)}</div>
    <form onSubmit={save}>
     {formTab==="cadastro"&&<div><div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}>
       <input placeholder="Código interno" value={form.code} onChange={e=>set("code",e.target.value)} required/><input placeholder="Código de barras" value={form.barcode} onChange={e=>set("barcode",e.target.value)}/><input placeholder="Descrição" value={form.description} onChange={e=>set("description",e.target.value)} required style={{gridColumn:"span 2"}}/>
       <select value={form.categoryId} onChange={e=>set("categoryId",e.target.value)}><option value="">Categoria</option>{cats.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select value={form.supplierId} onChange={e=>set("supplierId",e.target.value)}><option value="">Fornecedor</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><input placeholder="Marca" value={form.brand} onChange={e=>set("brand",e.target.value)}/><input placeholder="Modelo / referência" value={form.model} onChange={e=>set("model",e.target.value)}/><input placeholder="Cor" value={form.color} onChange={e=>set("color",e.target.value)}/><input placeholder="Tamanho (ex.: 52-18-140)" value={form.frameSize} onChange={e=>set("frameSize",e.target.value)}/><input placeholder="Formato" value={form.frameShape} onChange={e=>set("frameShape",e.target.value)}/><input placeholder="Material" value={form.material} onChange={e=>set("material",e.target.value)}/><input type="number" placeholder="Lente mm" value={form.lensWidth} onChange={e=>set("lensWidth",e.target.value)}/><input type="number" placeholder="Ponte mm" value={form.bridgeWidth} onChange={e=>set("bridgeWidth",e.target.value)}/><input type="number" placeholder="Haste mm" value={form.templeLength} onChange={e=>set("templeLength",e.target.value)}/><select value={form.unit} onChange={e=>set("unit",e.target.value)}><option value="UN">UN — Unidade</option><option value="PAR">PAR — Par</option><option value="PC">PC — Peça</option><option value="CX">CX — Caixa</option><option value="FR">FR — Frasco</option><option value="SERV">SERV — Serviço</option><option value="H">H — Hora</option><option value="KG">KG — Quilograma</option><option value="G">G — Grama</option><option value="L">L — Litro</option><option value="ML">ML — Mililitro</option><option value="M">M — Metro</option></select>
      </div></div>}
     {formTab==="estoque"&&<div><div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}><label>Custo unitário<input type="number" step="0.01" min="0" value={form.cost} onChange={e=>set("cost",e.target.value)}/></label><label>Preço de venda<input type="number" step="0.01" min="0" value={form.salePrice} onChange={e=>set("salePrice",e.target.value)}/></label>{!selected&&<label>Estoque inicial<input type="number" step="0.001" min="0" value={form.initialStock} onChange={e=>set("initialStock",e.target.value)}/></label>}<label>Estoque mínimo<input type="number" step="0.001" min="0" value={form.minimumStock} onChange={e=>set("minimumStock",e.target.value)}/></label><label style={{display:"flex",alignItems:"center",gap:7,fontSize:12}}><input type="checkbox" checked={form.stockControlled!==false} onChange={e=>set("stockControlled",e.target.checked)}/> Controla estoque</label><div><small style={{display:"block",color:"var(--muted)"}}>Valor do estoque inicial</small><strong>{money(Number(form.initialStock||0)*Number(form.cost||0))}</strong></div></div><div className="panel" style={{padding:14,marginTop:12}}><b>Saldo atual</b><div style={{fontSize:22,fontWeight:800,marginTop:5}}>{selected?String(Number(selected.stock||0).toFixed(3))+" "+(selected.unit||"UN"):"Será calculado após salvar"}</div><small style={{color:"var(--muted)"}}>Para alterar o saldo de um produto existente, use as operações de estoque.</small></div></div>}
     {formTab==="fiscal"&&<div style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:10}}><input placeholder="NCM" value={form.ncm} onChange={e=>set("ncm",e.target.value)}/><input placeholder="CEST" value={form.cest} onChange={e=>set("cest",e.target.value)}/><input placeholder="CFOP" value={form.cfop} onChange={e=>set("cfop",e.target.value)}/><input placeholder="Origem fiscal" value={form.origin} onChange={e=>set("origin",e.target.value)}/><input placeholder="Código tributário" value={form.taxCode} onChange={e=>set("taxCode",e.target.value)}/></div>}
     {formTab==="publicacao"&&<div><div className="panel" style={{padding:14,marginBottom:12}}><b>Publicação no site MB Óptica</b><p style={{margin:"6px 0 0",color:"var(--muted)",fontSize:12}}>O MB Gestão é a fonte mestre. Esta área controla apenas o que será enviado ao catálogo público.</p></div><div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" checked={Boolean(form.publishedOnSite)} onChange={e=>set("publishedOnSite",e.target.checked)}/> Publicar no site</label><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" checked={Boolean(form.siteFeatured)} onChange={e=>set("siteFeatured",e.target.checked)}/> Destacar produto</label><label>Coleção no site<select value={form.siteCollectionSlug} onChange={e=>set("siteCollectionSlug",e.target.value)}><option value="">Selecione a coleção</option>{siteCollections.map(x=><option key={x.slug} value={x.slug}>{x.name}</option>)}</select></label><label>Ordem<input type="number" min="0" value={form.siteSortOrder} onChange={e=>set("siteSortOrder",e.target.value)}/></label><label>Preço público<input type="number" step="0.01" min="0" placeholder={String(form.salePrice||"0")} value={form.sitePrice} onChange={e=>set("sitePrice",e.target.value)}/></label><label style={{gridColumn:"span 3"}}>Descrição pública<textarea rows={4} value={form.siteDescription} placeholder={form.description||"Descrição usada no site"} onChange={e=>set("siteDescription",e.target.value)} /></label></div>{selected&&<div style={{marginTop:12,padding:12,border:"1px solid var(--line)",borderRadius:10}}><b>Status:</b> {selected.publishedOnSite?"Publicado no site":"Não publicado"}{selected.siteSyncedAt?<small style={{display:"block",color:"var(--muted)",marginTop:4}}>Última sincronização: {new Date(selected.siteSyncedAt).toLocaleString("pt-BR")}</small>:null}{selected.siteSyncError?<small style={{display:"block",color:"#a33",marginTop:4}}>Erro: {selected.siteSyncError}</small>:null}</div>}</div>}
{formTab==="foto"&&<div style={{display:"grid",gridTemplateColumns:"260px 1fr",gap:18,alignItems:"start"}}><div style={{width:240,height:240,border:"1px dashed var(--line)",borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",overflow:"hidden",background:"var(--surface-soft)"}}>{form.photoData?<img src={form.photoData} alt="Foto do produto" style={{width:"100%",height:"100%",objectFit:"contain"}}/>:<span style={{color:"var(--muted)",fontSize:12,textAlign:"center",padding:20}}>Sem foto cadastrada</span>}</div><div><label className="secondary" style={{display:"inline-flex",alignItems:"center",cursor:"pointer"}}>📷 Anexar foto<input type="file" accept="image/*" style={{display:"none"}} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{setMsg("Preparando foto...");const data=await compressPhoto(file);set("photoData",data);setMsg("Foto carregada. Salve o produto para gravar a alteração.");}catch(err){setMsg(err instanceof Error?err.message:"Não foi possível preparar a foto.");}}}/></label><button type="button" className="secondary" style={{marginLeft:8}} disabled={!form.photoData} onClick={()=>set("photoData","")}>Remover foto</button><p style={{marginTop:12,color:"var(--muted)",fontSize:12,lineHeight:1.6}}>A imagem é reduzida automaticamente para uso no sistema e fica vinculada ao cadastro do produto para futuras atualizações.</p></div></div>}
     <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:18,paddingTop:14,borderTop:"1px solid var(--line)"}}><button type="button" className="secondary" onClick={()=>setOpen(false)}>Cancelar</button><button className="primary" type="submit">Salvar produto</button></div>
    </form>
   </div>
  </div>}
  <div className="panel" style={{marginTop:12}}>
   <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap",padding:"12px 14px",borderBottom:"1px solid var(--line)"}}><div><b>Produtos cadastrados</b><div style={{fontSize:12,color:"var(--muted)"}}>{filtered.length} produto(s) exibido(s) · {integrated} integrado(s) do BeepStart</div></div><div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}><span style={{fontSize:12,fontWeight:700,background:"#f4ead8",padding:"7px 10px",borderRadius:8}}>{selectedIds.length} selecionado(s)</span><button className="secondary" disabled={bulkBusy||selectedIds.length===0} onClick={()=>runBulkAction("archive")} style={{border:"1px solid #9a6b2f",background:selectedIds.length?"#fff7e8":"#f3f4f6",color:selectedIds.length?"#704719":"#9ca3af",fontWeight:700,opacity:selectedIds.length?1:.75}}>{bulkBusy?"Processando...":"Arquivar selecionados"}</button><button className="secondary" disabled={bulkBusy||selectedIds.length===0} onClick={()=>runBulkAction("delete")} style={{border:"1px solid #b91c1c",background:selectedIds.length?"#fff1f2":"#f3f4f6",color:selectedIds.length?"#b91c1c":"#9ca3af",fontWeight:700,opacity:selectedIds.length?1:.75}}>Excluir selecionados</button><button className="secondary" disabled={bulkBusy||selectedIds.length===0} onClick={()=>setSelectedIds([])}>Limpar seleção</button><button className="primary" onClick={openNewProduct}>+ Adicionar produto</button></div></div>
   <div className="table">
    <div className="row header" style={{gridTemplateColumns:"34px 58px 1.7fr .9fr .9fr .9fr .9fr .8fr .9fr 1.2fr"}}><span><input aria-label="Selecionar todos os produtos filtrados" title="Selecionar todos os produtos filtrados" type="checkbox" checked={allFilteredSelected} onChange={e=>toggleFilteredSelection(e.target.checked)} style={{appearance:"auto",WebkitAppearance:"checkbox",width:20,height:20,accentColor:"#9a6b2f",cursor:"pointer",display:"inline-block",opacity:1,visibility:"visible",margin:0}} /></span><span>Foto</span><span>Produto</span><span>Categoria</span><span>Fornecedor</span><span>Cor</span><span>Tamanho</span><span>Preço</span><span>Estoque</span><span>Ações</span></div>
    {filtered.map(p=><div className="row" key={p.id} style={{gridTemplateColumns:"34px 58px 1.7fr .9fr .9fr .9fr .9fr .8fr .9fr 1.2fr"}}><span><input aria-label={`Selecionar ${p.description}`} title={`Selecionar ${p.description}`} type="checkbox" checked={selectedIds.includes(p.id)} onChange={e=>setSelectedIds(current=>e.target.checked?[...current,p.id]:current.filter(id=>id!==p.id))} style={{appearance:"auto",WebkitAppearance:"checkbox",width:20,height:20,accentColor:"#9a6b2f",cursor:"pointer",display:"inline-block",opacity:1,visibility:"visible",margin:0}}/></span><span>{p.photoData?<img src={p.photoData} alt="" style={{width:42,height:42,objectFit:"contain",borderRadius:8,border:"1px solid var(--line)",background:"#fff"}}/>:<span style={{display:"inline-flex",width:42,height:42,borderRadius:8,alignItems:"center",justifyContent:"center",background:"var(--surface-soft)",color:"var(--muted)"}}>—</span>}</span><span><b>{p.brand||""}</b>{p.brand?" · ":""}{p.model||p.description}{p.integratedFromBeepStart&&<small style={{display:"block",color:"#147d70",fontWeight:700}}>✓ BeepStart · código original: {p.legacyIntegration?.sourceCode||"não localizado no registro legado"}</small>}</span><span>{p.category?.name||"—"}</span><span>{p.supplier?.name||"—"}</span><span>{p.color||"—"}</span><span>{p.frameSize||"—"}</span><span>R$ {Number(p.salePrice||0).toFixed(2)}</span><span style={{fontWeight:600,color:p.stockControlled===false?"#147d70":p.lowStock?"#a33":"inherit"}}>{p.stockControlled===false?"Não gera estoque":<>{Number(p.stock||0).toFixed(3)} {p.unit} {p.lowStock?"· baixo":""}</>}</span><span style={{display:"flex",gap:7,flexWrap:"wrap"}}><button className="link-button" onClick={()=>edit(p)}>Editar</button><button className="link-button" onClick={()=>openStock("entry",p.id)}>Estoque</button><button className="link-button" onClick={()=>{setLabelProduct(p);setLabelQty(1)}}>🏷 Etiqueta</button><button className="link-button" onClick={()=>publishToSite(p)}>{p.publishedOnSite?"🌐 Retirar site":"🌐 Publicar site"}</button></span></div>)}
    {!filtered.length&&<div style={{padding:22,textAlign:"center",color:"var(--muted)"}}>Nenhum produto encontrado.</div>}
   </div>
  </div>

  {stockOpen&&<div style={{position:"fixed",inset:0,zIndex:1100,background:"rgba(15,23,42,.48)",display:"flex",alignItems:"center",justifyContent:"center",padding:18}}><div className="panel" style={{width:"min(1050px,100%)",maxHeight:"92vh",overflowY:"auto",padding:20,boxShadow:"0 24px 80px rgba(0,0,0,.22)"}}>
    <div className="panel-heading" style={{padding:0,marginBottom:12}}><div><span className="eyebrow">OPERAÇÃO</span><h2>Produtos e estoque</h2><p>Entradas, saídas, ajustes, devoluções e inventário sem sair do cadastro de produtos.</p></div><button className="secondary" onClick={()=>setStockOpen(false)}>Fechar</button></div>
    <div style={{display:"flex",gap:6,flexWrap:"wrap",borderBottom:"1px solid var(--line)",paddingBottom:10,marginBottom:14}}>{[["entry","Entrada"],["exit","Saída"],["adjustment","Ajuste"],["devolution","Devolução"],["inventory","Inventário"],["movements","Movimentações"]].map(([id,label])=><button type="button" key={id} className={stockTab===id?"primary":"secondary"} onClick={()=>setStockTab(id as any)}>{label}</button>)}</div>
    {stockTab==="movements"&&<div className="table"><div className="row header" style={{gridTemplateColumns:"1fr 1fr 1.5fr 1fr 2fr"}}><span>Data</span><span>Tipo</span><span>Produto</span><span>Quantidade</span><span>Detalhes</span></div>{movements.map(m=><div className="row" key={m.id} style={{gridTemplateColumns:"1fr 1fr 1.5fr 1fr 2fr"}}><span>{m.createdAt?new Date(m.createdAt).toLocaleString("pt-BR"):"—"}</span><span>{m.type==="ENTRADA"?"ENTRADA":m.type==="SAIDA"?"SAÍDA":m.type}</span><span>{m.product?.code} · {m.product?.description}</span><span>{Number(m.quantity||0).toFixed(3)} {m.product?.unit||""}</span><span>{m.notes||"—"}{m.lotLinks?.[0]?.lot?.code?" · Lote "+m.lotLinks[0].lot.code:""}</span></div>)}{!movements.length&&<div style={{padding:22,textAlign:"center",color:"var(--muted)"}}>Nenhuma movimentação encontrada.</div>}</div>}
    {stockTab==="inventory"&&<div><div className="panel" style={{padding:14,marginBottom:12}}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}><div><b>Inventário físico</b><p style={{margin:"6px 0 0",color:"var(--muted)",fontSize:12}}>Confira o saldo e registre a quantidade encontrada. A ficha PDF pode ser impressa para a contagem presencial; gerar a ficha não altera o estoque.</p></div><button type="button" className="secondary" onClick={()=>printInventorySheet(rows.filter(p=>p.stockControlled!==false))}>▤ Gerar ficha de balanço em PDF</button></div></div><div className="table"><div className="row header" style={{gridTemplateColumns:"1fr 1.8fr .9fr .9fr 1.2fr"}}><span>Código</span><span>Produto</span><span>Cor</span><span>Tamanho</span><span>Estoque / contagem</span></div>{rows.filter(p=>p.stockControlled!==false).map(p=><div className="row" key={p.id} style={{gridTemplateColumns:"1fr 1.8fr .9fr .9fr 1.2fr"}}><span>{p.code}</span><span>{p.description}</span><span>{p.color||"—"}</span><span>{p.frameSize||"—"}</span><span style={{display:"flex",gap:8,alignItems:"center"}}><small>Sistema: {Number(p.stock||0).toFixed(3)} {p.unit}</small><input type="number" min="0" step="0.001" value={inventory[p.id]??p.stock} onChange={e=>setInventory({...inventory,[p.id]:e.target.value})}/></span></div>)}</div><button className="primary" style={{marginTop:12}} disabled={stockBusy} onClick={submitInventory}>{stockBusy?"Concluindo...":"Concluir inventário"}</button></div>}
    {stockTab!=="inventory"&&stockTab!=="movements"&&<form onSubmit={submitStock} style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}><select required value={stockForm.productId} onChange={e=>setStockForm({...stockForm,productId:e.target.value})} style={{gridColumn:"span 2"}}><option value="">Selecione o produto</option>{rows.map(p=><option key={p.id} value={p.id}>{p.code} — {p.description}</option>)}</select><input required type="number" min="0.001" step="0.001" placeholder="Quantidade" value={stockForm.quantity} onChange={e=>setStockForm({...stockForm,quantity:e.target.value})}/>{(stockTab==="entry"||stockTab==="adjustment"||stockTab==="devolution")&&<input type="number" min="0" step="0.01" placeholder="Custo do lote (opcional)" value={stockForm.cost} onChange={e=>setStockForm({...stockForm,cost:e.target.value})}/>} {(stockTab==="entry"||stockTab==="adjustment"||stockTab==="devolution")&&<input placeholder="Código do lote" value={stockForm.code} onChange={e=>setStockForm({...stockForm,code:e.target.value})}/>} {stockTab==="entry"&&<input type="date" value={stockForm.entry} onChange={e=>setStockForm({...stockForm,entry:e.target.value})}/>} {stockTab==="entry"&&<input type="date" value={stockForm.expiresAt} onChange={e=>setStockForm({...stockForm,expiresAt:e.target.value})}/>}<input placeholder={stockTab==="entry"?"Motivo / observação":"Motivo / observação (venda, perda, ajuste...)"} value={stockForm.reason} onChange={e=>setStockForm({...stockForm,reason:e.target.value})} style={{gridColumn:"span 2"}}/><button className="primary" type="submit" disabled={stockBusy}>{stockBusy?"Salvando...":stockTab==="entry"?"Registrar entrada":stockTab==="exit"?"Registrar saída":stockTab==="adjustment"?"Registrar ajuste":"Registrar devolução"}</button></form>}
   </div></div>}
  {labelCatalogOpen&&<div style={{position:"fixed",inset:0,zIndex:1050,background:"rgba(15,23,42,.48)",display:"flex",alignItems:"center",justifyContent:"center",padding:18}}><div className="panel" style={{width:"min(1050px,100%)",maxHeight:"92vh",overflowY:"auto",padding:20,boxShadow:"0 24px 80px rgba(0,0,0,.22)"}}>
   <div className="panel-heading" style={{padding:0,marginBottom:12}}>
    <div><span className="eyebrow">IMPRESSÃO</span><h2>Etiquetas de óculos</h2><p>Selecione um produto cadastrado e imprima a etiqueta para a haste.</p></div>
    <button className="secondary" onClick={()=>setLabelCatalogOpen(false)}>Fechar</button>
   </div>
   <div className="toolbar" style={{marginBottom:10}}>
    <input value={labelSearch} onChange={e=>setLabelSearch(e.target.value)} placeholder="Buscar produto, código, marca, modelo, cor ou tamanho..." />
   </div>
   {!rows.length&&<div style={{padding:18,textAlign:"center",color:"var(--muted)"}}>Cadastre pelo menos um produto para habilitar a impressão da etiqueta.</div>}
   {!!rows.length&&<div className="table">
    <div className="row header"><span>Código</span><span>Produto</span><span>Marca / modelo</span><span>Preço</span><span>Etiqueta</span></div>
    {rows.filter(p=>(p.code+" "+(p.barcode||"")+" "+p.description+" "+(p.brand||"")+" "+(p.model||"")+" "+(p.color||"")+" "+(p.frameSize||"")).toLowerCase().includes(labelSearch.toLowerCase())).map(p=><div className="row" key={p.id}>
     <strong>{p.code}</strong><span>{p.description}</span><span>{p.brand||"—"}{p.model?" · "+p.model:""}</span><span>R$ {Number(p.salePrice||0).toFixed(2)}</span>
     <button className="link-button" onClick={()=>{setLabelProduct(p);setLabelQty(1);setLabelCatalogOpen(false)}}>🏷 Imprimir</button>
    </div>)}
   </div>}
  </div></div>}

  {labelProduct&&<div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(15,23,42,.45)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
   <div className="panel" style={{width:"min(760px,100%)",maxHeight:"90vh",overflowY:"auto",padding:18,boxShadow:"0 20px 60px rgba(0,0,0,.2)"}}>
    <div className="panel-heading" style={{padding:0,marginBottom:12}}>
     <div><span className="eyebrow">ETIQUETA</span><h2>{labelProduct.brand||"MB ÓPTICA"} · {labelProduct.model||labelProduct.description}</h2><p>Impressão da etiqueta do produto selecionado.</p></div>
     <button className="secondary" onClick={()=>setLabelProduct(null)}>Fechar</button>
    </div>
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,alignItems:"center"}}>
     <div className="panel" style={{padding:14}}>
      <b>Conteúdo</b>
      <div style={{marginTop:8,fontSize:13,lineHeight:1.7}}>Marca: {labelProduct.brand||"—"}<br/>Modelo: {labelProduct.model||labelProduct.description}<br/>Código: {labelProduct.barcode||labelProduct.code}<br/>Preço: R$ {Number(labelProduct.salePrice||0).toFixed(2)}<br/>Tamanho: {labelProduct.frameSize||"—"}</div>
     </div>
     <div className="panel" style={{padding:14}}>
      <label style={{display:"block"}}>Quantidade<input type="number" min={1} max={100} value={labelQty} onChange={e=>setLabelQty(Number(e.target.value)||1)} style={{marginTop:6}}/></label>
      <button className="primary" style={{marginTop:10,width:"100%"}} onClick={()=>printLabels(labelProduct,labelQty)}>🖨 Imprimir etiquetas 95 × 12 mm</button>
      <small style={{display:"block",marginTop:8,color:"var(--muted)"}}>A etiqueta é gerada para o produto selecionado. O ajuste final de escala depende da impressora e do driver.</small>
     </div>
    </div>
   </div>
  </div>} </section>;
}
