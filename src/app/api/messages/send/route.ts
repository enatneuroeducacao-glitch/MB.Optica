import {NextResponse} from "next/server";
import {requireRole} from "@/lib/auth";

const resendBase="https://api.resend.com";
const allowedRoles=["ADMIN","GERENTE","VENDEDOR","FINANCEIRO","LABORATORIO"];
const MAX_ATTACHMENT_BYTES=15*1024*1024;
const MAX_FILE_BYTES=8*1024*1024;

function cleanAddress(value: unknown) {
  return typeof value==="string" ? value.trim() : "";
}
function addressList(value: unknown) {
  const values=Array.isArray(value)?value:[value];
  return values.map(cleanAddress).filter(Boolean);
}
function validEmail(value:string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function POST(req: Request){
  try{
    const user=await requireRole(allowedRoles);
    const key=process.env.RESEND_API_KEY;
    if(!key) return NextResponse.json({error:"RESEND_API_KEY não configurada no ambiente do MB Gestão."},{status:503});
    const payload=await req.json().catch(()=>null);
    if(!payload||typeof payload!=="object")return NextResponse.json({error:"Conteúdo da mensagem inválido."},{status:400});
    const to=addressList(payload.to);
    const cc=addressList(payload.cc);
    const bcc=addressList(payload.bcc);
    const subject=cleanAddress(payload.subject);
    const text=typeof payload.text==="string"?payload.text.trim():"";
    if(!to.length)return NextResponse.json({error:"Informe pelo menos um destinatário."},{status:400});
    if(!subject)return NextResponse.json({error:"Informe o assunto."},{status:400});
    if(!text)return NextResponse.json({error:"Informe a mensagem."},{status:400});
    if([...to,...cc,...bcc].some(address=>!validEmail(address)))return NextResponse.json({error:"Um ou mais endereços de e-mail são inválidos."},{status:400});
    if(to.length>20||cc.length>20||bcc.length>20)return NextResponse.json({error:"Limite de 20 destinatários por campo."},{status:400});
    const incoming=Array.isArray(payload.attachments)?payload.attachments:[];
    if(incoming.length>10)return NextResponse.json({error:"É permitido anexar até 10 arquivos por mensagem."},{status:400});
    let totalBytes=0;
    const attachments=[];
    for(const item of incoming){
      const filename=cleanAddress(item?.filename).replace(/[\\/\\r\\n]/g,"_").slice(0,180);
      const content=typeof item?.content==="string"?item.content:"";
      if(!filename||!content||!/^[A-Za-z0-9+/]+={0,2}$/.test(content))return NextResponse.json({error:"Um dos anexos está inválido."},{status:400});
      const size=Math.floor(content.length*3/4)-(content.endsWith("==")?2:content.endsWith("=")?1:0);
      if(size>MAX_FILE_BYTES)return NextResponse.json({error:"Cada anexo deve ter no máximo 8 MB."},{status:413});
      totalBytes+=size;
      attachments.push({filename,content});
    }
    if(totalBytes>MAX_ATTACHMENT_BYTES)return NextResponse.json({error:"O tamanho total dos anexos não pode ultrapassar 15 MB."},{status:413});
    const sender=user.mbEmail || process.env.RESEND_FROM?.trim() || "MB Óptica <atendimentoMB@mboptica.com.br>";
    const from=sender.includes("<") ? sender : `${user.name} <${sender}>`;
    const html=text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\n/g,"<br>");
    const r=await fetch(resendBase+"/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({from,to,...(cc.length?{cc}:{}),...(bcc.length?{bcc}:{}),subject,text,html,...(attachments.length?{attachments}:{})}),cache:"no-store"});
    const data=await r.json().catch(()=>({}));
    if(!r.ok)return NextResponse.json({error:data?.message||"A Resend recusou o envio do e-mail."},{status:r.status});
    return NextResponse.json({ok:true,id:data?.id||null});
  }catch(error){
    const message=String(error); const status=message.includes("FORBIDDEN")?403:message.includes("UNAUTHORIZED")?401:500;
    return NextResponse.json({error:status===500?"Não foi possível enviar o e-mail.":message},{status});
  }
}
