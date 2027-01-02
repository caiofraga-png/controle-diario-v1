import { useEffect, useMemo, useState } from "react";
import ExcelJS from "exceljs";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { requireFirebase } from "../web/firebaseClient";

type Importer={id:string;nome:string;descricao:string;icone:string;perfis:string[];ordem:number;ativo:boolean;tarefaId?:string};
type Catalog={schemaVersion:1;importadores:Importer[]};
const PILOT:Importer={id:"retirada-equipamentos",nome:"Retirada de Equipamentos",descricao:"Consolida os arquivos Agendadas, Criadas do Dia e Demanda do Dia.",icone:"📦",perfis:[],ordem:0,ativo:true};
const TMA_PILOT:Importer={id:"tma-aprovacao",nome:"TMA APROVAÇÃO",descricao:"Filtra aprovações e gera os dados para análise de TMA.",icone:"⏱️",perfis:[],ordem:1,ativo:true};
const VISTORIAS_PILOT:Importer={id:"vistorias",nome:"VISTORIAS",descricao:"Filtra atividades de vistoria e organiza os dados para exportação.",icone:"🔎",perfis:[],ordem:2,ativo:true};
const CTO_PILOT:Importer={id:"feitos-ligacao-cto",nome:"FEITOS - LIGAÇÃO CTO",descricao:"Organiza os registros de ligação CTO para exportação.",icone:"🔌",perfis:[],ordem:3,ativo:true};
const VENDAS_LESTE_PILOT:Importer={id:"vendas-leste-up-mesh",nome:"VENDAS - LESTE UP E ALUGUEL MESH",descricao:"Distribui os registros entre VENDAS - UP e VENDAS - ALUGUEL MESH.",icone:"🛍️",perfis:[],ordem:5,ativo:true};
const UPCLOUD_PILOT:Importer={id:"up-cloud-camera",nome:"UP CLOUD - CAMERA",descricao:"Filtra atividades inválidas e organiza os dados de UP CLOUD - CAMERA.",icone:"☁️",perfis:[],ordem:4,ativo:true};
const FEITOS_LESTE_PILOT:Importer={id:"feitos-leste-up-mesh",nome:"FEITOS - LESTE UP E ALUGUEL MESH",descricao:"Distribui atividades concluídas entre FEITOS - UP e FEITOS - ALUGUEL MESH.",icone:"✅",perfis:[],ordem:6,ativo:true};
const LESTE_PLAY_PILOT:Importer={id:"leste-play",nome:"LESTE PLAY",descricao:"Filtra atividades do Leste Play e organiza os dados para PACOTES LESTE PLAY.",icone:"▶️",perfis:[],ordem:7,ativo:true};
const VENDAS_CAMERA_PILOT:Importer={id:"vendas-camera",nome:"VENDAS - CAMERA",descricao:"Filtra vendas de câmera e organiza os dados para a aba VENDAS - CAMERA.",icone:"📷",perfis:[],ordem:8,ativo:true};
const EMPTY:Catalog={schemaVersion:1,importadores:[PILOT,TMA_PILOT,VISTORIAS_PILOT,CTO_PILOT,UPCLOUD_PILOT,VENDAS_LESTE_PILOT,FEITOS_LESTE_PILOT,LESTE_PLAY_PILOT,VENDAS_CAMERA_PILOT]};
const IMPORTER_POPUP_INSTRUCTION="Informe o(s) arquivo(s) e baixe os dados prontos para análise";
const makeId=()=>globalThis.crypto?.randomUUID?.()??`importador-${Date.now()}`;
const norm=(v:unknown)=>String(v??"").trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
function unwrap(v:unknown):unknown{if(v&&typeof v==="object"&&!(v instanceof Date)){const x=v as any;if(typeof x.hyperlink==="string")return x.hyperlink;if(typeof x.text==="string")return x.text;if(Array.isArray(x.richText))return x.richText.map((p:any)=>p.text??"").join("");if("result" in x)return x.result;}return v??"";}
const text=(v:unknown)=>{const x=unwrap(v);return x instanceof Date?x.toISOString():String(x).trim();};
const dateValue=(v:unknown)=>{const x=unwrap(v);if(x instanceof Date)return x.getTime();if(typeof x==="number")return Date.UTC(1899,11,30)+x*86400000;return Date.parse(String(x??""))||0;};
type SourceRow={values:unknown[];headers:string[];source:string;order:number};
async function readRows(file:File,source:string,order:number):Promise<SourceRow[]>{
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(await file.arrayBuffer());
 const ws=wb.worksheets[0];if(!ws)throw new Error(`O arquivo ${file.name} não possui uma planilha.`);
 const headerRow=ws.getRow(1);const headers:string[]=[];
 for(let c=1;c<=ws.columnCount;c++)headers[c-1]=String(headerRow.getCell(c).value??"").trim();
 const rows:SourceRow[]=[];
 ws.eachRow((row,rowNumber)=>{if(rowNumber===1)return;const values:unknown[]=[];for(let c=1;c<=headers.length;c++)values[c-1]=row.getCell(c).value; if(values.some(v=>v!==null&&v!==undefined&&String(v).trim()!==""))rows.push({values,headers,source,order});});
 return rows;
}
function headerIndex(row:SourceRow,name:string){return row.headers.findIndex(h=>norm(h)===norm(name));}
function field(row:SourceRow,name:string){const i=headerIndex(row,name);return i<0?"":unwrap(row.values[i]);}
function fieldAny(row:SourceRow,names:string[]){for(const name of names){const v=field(row,name);if(String(v??"").trim())return v;}return "";}
function equipment(value:unknown){const raw=String(value??"").trim();if(!raw)return ["",""];const i=raw.indexOf("|");return i<0?[raw,""]:[raw.slice(0,i).trim(),raw.slice(i+1).trim()];}
function consolidatedFileName(importerName:string){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"2-digit",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const part=(type:string)=>parts.find(p=>p.type===type)?.value??"00";
 const date=`${part("year")}${part("month")}${part("day")}`;
 const name=importerName.trim().toLocaleUpperCase("pt-BR").replace(/[<>:"/\\\\|?*]/g,"-");
 return `${date} - ${name}_CONSOLIDADO.xlsx`;
}
function parseTmaDate(v:unknown):Date|null{
 const x=unwrap(v);if(x instanceof Date&&!isNaN(x.getTime()))return x;
 if(typeof x==="number")return new Date(Date.UTC(1899,11,30)+x*86400000);
 const s=String(x??"").trim();if(!s)return null;
 const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
 if(m)return new Date(Number(m[3]),Number(m[2])-1,Number(m[1]),Number(m[4]),Number(m[5]),Number(m[6]??0));
 const d=new Date(s);return isNaN(d.getTime())?null:d;
}
function lastPipePart(v:unknown){const s=String(unwrap(v)??"");const p=s.split("|");return String(p[p.length-1]??"").trim();}
async function generateTmaAprovacao(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"TMA APROVAÇÃO",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["ticket","titulo","nome_cli","cidade","bairro","estado_atividade","ultima_designacao_atendente","ultima_designacao_data","aprovada_por","aprovada_em"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const allowed=new Set(["aprovada","concluida com sucesso"]),selected=rows.filter(r=>allowed.has(norm(field(r,"estado_atividade")))&&!norm(field(r,"titulo")).includes("reativacao interna"));
 if(!selected.length)throw new Error("Nenhum registro permaneceu após aplicar os filtros de TMA APROVAÇÃO.");
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("TMA APROVAÇÃO");
 ws.addRow(["aprovada_em","ticket","nome_cli","cidade","bairro","estado_atividade","ultima_designacao_atendente","ultima_designacao_data","aprovada_por","aprovada_em"]);
 for(const r of selected){
  const approved=parseTmaDate(field(r,"aprovada_em")),assigned=parseTmaDate(field(r,"ultima_designacao_data"));
  ws.addRow([approved?new Date(approved.getFullYear(),approved.getMonth(),approved.getDate()):field(r,"aprovada_em"),field(r,"ticket"),field(r,"nome_cli"),field(r,"cidade"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"estado_atividade"),field(r,"ultima_designacao_atendente"),assigned??field(r,"ultima_designacao_data"),lastPipePart(field(r,"aprovada_por")),lastPipePart(field(r,"aprovada_em"))]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=Array.from({length:10},()=>({width:23}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,excluidas:rows.length-selected.length,geradas:selected.length};
}

async function generateFeitosLigacaoCto(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"FEITOS - LIGAÇÃO CTO",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["ticket","titulo","subtipo","nome_cli","condominio","endereco","cidade","bairro","referencia","cep","ticket_criado_em","data_preagendamento","periodo","data_visita","tipo_atividade","estado_atividade","responsavel_nome"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const headers=["data","ticket","titulo","subtipo","nome_cli","condominio","endereco","cidade","bairro","referencia","cep","ticket_criado_em","data_preagendamento","periodo","data_visita","tipo_atividade","estado_atividade","responsavel_nome"];
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("FEITOS - LIGAÇÃO CTO");ws.addRow(headers);
 for(const r of rows){
  const raw=field(r,"data_visita"),parsed=parseTmaDate(raw);
  const dateOnly=parsed?new Date(parsed.getFullYear(),parsed.getMonth(),parsed.getDate()):raw;
  ws.addRow([dateOnly,field(r,"ticket"),field(r,"titulo"),field(r,"subtipo"),field(r,"nome_cli"),field(r,"condominio"),field(r,"endereco"),field(r,"cidade"),field(r,"bairro"),field(r,"referencia"),field(r,"cep"),field(r,"ticket_criado_em"),field(r,"data_preagendamento"),field(r,"periodo"),raw,field(r,"tipo_atividade"),field(r,"estado_atividade"),field(r,"responsavel_nome")]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=headers.map(()=>({width:22}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,geradas:rows.length};
}


type VendasLesteManual={linha:number;ticket:string;titulo:string;subtipo:string;plano:string;motivo:string};
function vendasLesteDestinationTitle(value:unknown){const v=norm(value).toUpperCase().replace(/\s+/g," ");if(v==="ADESAO LESTE UP")return "UP";if(v==="ADESAO WI-FI"||v==="ADESAO WI FI")return "MESH";return "";}
function vendasLesteDestinationPlan(value:unknown){const v=norm(value).toUpperCase().replace(/\s+/g," ");if(v==="ALUGUEL LESTE UP")return "UP";if(/^ALUGUEL ROTEADOR(?:\b|$)/.test(v))return "MESH";return "";}
async function analyzeVendasLeste(file:File){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"VENDAS - LESTE UP E ALUGUEL MESH",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["ticket","titulo","subtipo","nome_cli","endereco","bairro","cidade","planoservicoextra","planoservicoextravalor","estado_atividade","atividade_criada_por"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const excluded=new Set(["rejeitada","retratada","concluida sem sucesso"]);let excluidas=0,semTicket=0;
 const manual:VendasLesteManual[]=[];
 rows.forEach((r,i)=>{
  if(excluded.has(norm(field(r,"estado_atividade")).replace(/\s+/g," "))){excluidas++;return;}
  const ticket=String(field(r,"ticket")??"").trim();if(!ticket){semTicket++;return;}
  const signs=[vendasLesteDestinationTitle(field(r,"titulo")),vendasLesteDestinationTitle(field(r,"subtipo")),vendasLesteDestinationPlan(field(r,"planoservicoextra"))].filter(Boolean),destinations=[...new Set(signs)];
  if(destinations.length!==1)manual.push({linha:i+2,ticket,titulo:String(field(r,"titulo")??""),subtipo:String(field(r,"subtipo")??""),plano:String(field(r,"planoservicoextra")??""),motivo:destinations.length>1?"Indicadores apontam para destinos diferentes.":"Nenhum indicador identificou o destino."});
 });
 return {rows,manual,excluidas,semTicket};
}

type FeitosLesteManual={linha:number;ticket:string;titulo:string;subtipo:string;plano:string;motivo:string};
async function analyzeFeitosLeste(file:File){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"FEITOS - LESTE UP E ALUGUEL MESH",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["ticket","titulo","subtipo","nome_cli","endereco","bairro","cidade","planoservicoextra","planoservicoextravalor","estado_atividade","atividade_criada_por"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 let excluidas=0,semTicket=0;const elegiveis:SourceRow[]=[],manual:FeitosLesteManual[]=[];
 rows.forEach((r,i)=>{
  if(norm(field(r,"estado_atividade")).replace(/\\s+/g," ")!=="concluida com sucesso"){excluidas++;return;}
  const ticket=String(field(r,"ticket")??"").trim();if(!ticket){semTicket++;return;}const linhaElegivel=elegiveis.length+2;elegiveis.push(r);
  const sinais=[vendasLesteDestinationTitle(field(r,"titulo")),vendasLesteDestinationTitle(field(r,"subtipo")),vendasLesteDestinationPlan(field(r,"planoservicoextra"))].filter(Boolean),destinos=[...new Set(sinais)];
  if(destinos.length!==1)manual.push({linha:i+2,ticket,titulo:String(field(r,"titulo")??""),subtipo:String(field(r,"subtipo")??""),plano:String(field(r,"planoservicoextra")??""),motivo:destinos.length>1?"Indicadores apontam para destinos diferentes.":"Nenhum indicador identificou o destino."});
 });
 return {rows:elegiveis,manual,excluidas,semTicket,lidas:rows.length};
}
async function generateFeitosLeste(file:File,importerName:string){
 const analysis=await analyzeFeitosLeste(file),decisions:Record<number,string>={};
 for(const item of analysis.manual){
  const answer=window.prompt("Ticket: "+item.ticket+"\\nLinha: "+item.linha+"\\nTítulo: "+item.titulo+"\\nSubtipo: "+item.subtipo+"\\nPlano: "+item.plano+"\\n"+item.motivo+"\\n\\nDigite UP ou MESH para escolher a aba de destino.");
  if(answer===null)throw new Error("Importação cancelada. Nenhum arquivo foi gerado.");
  const choice=norm(answer).toUpperCase();if(choice!=="UP"&&choice!=="MESH")throw new Error("Destino inválido para o ticket "+item.ticket+". Digite UP ou MESH e execute novamente.");decisions[item.linha]=choice;
 }
 const wb=new ExcelJS.Workbook(),up=wb.addWorksheet("FEITOS - UP"),mesh=wb.addWorksheet("FEITOS - ALUGUEL MESH");
 const headers=["DATA","TICKET","TÍTULO","É ASSINANTE?","CLIENTE","RUA","BAIRRO","CIDADE","PLANO","VALOR","ESTADO DA ATIVIDADE","ATIVIDADE CRIADA POR","SETOR","SETOR"];
 up.addRow(headers);mesh.addRow(headers);
 for(const r of analysis.rows){
  const signs=[vendasLesteDestinationTitle(field(r,"titulo")),vendasLesteDestinationTitle(field(r,"subtipo")),vendasLesteDestinationPlan(field(r,"planoservicoextra"))].filter(Boolean),destinos=[...new Set(signs)],destino=destinos.length===1?destinos[0]:decisions[analysis.rows.indexOf(r)+2];
  const target=destino==="UP"?up:mesh;
  target.addRow(["",field(r,"ticket"),field(r,"titulo"),"",field(r,"nome_cli"),field(r,"endereco"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"cidade"),field(r,"planoservicoextra"),field(r,"planoservicoextravalor"),field(r,"estado_atividade"),field(r,"atividade_criada_por"),"",""]);
 }
 for(const ws of [up,mesh]){ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=headers.map((_,i)=>({width:[0,3,4,5,6,7,8,9,10,11].includes(i)?24:18}));}
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:analysis.lidas,excluidas:analysis.excluidas,semTicket:analysis.semTicket,up:up.rowCount-1,mesh:mesh.rowCount-1,manual:analysis.manual.length};
}

async function generateVendasLeste(file:File,importerName:string){
 const analysis=await analyzeVendasLeste(file);const decisions:Record<number,string>={};
 for(const item of analysis.manual){
  const answer=window.prompt("Ticket: "+item.ticket+"\nLinha: "+item.linha+"\nTítulo: "+item.titulo+"\nSubtipo: "+item.subtipo+"\nPlano: "+item.plano+"\n"+item.motivo+"\n\nDigite UP ou MESH para escolher a aba de destino.");
  if(answer===null)throw new Error("Importação cancelada. Nenhum arquivo foi gerado.");
  const choice=norm(answer).toUpperCase();if(choice!=="UP"&&choice!=="MESH")throw new Error("Destino inválido para o ticket "+item.ticket+". Digite UP ou MESH e execute novamente.");decisions[item.linha]=choice;
 }
 const wb=new ExcelJS.Workbook(),up=wb.addWorksheet("VENDAS - UP"),mesh=wb.addWorksheet("VENDAS - ALUGUEL MESH");
 const headers=["DATA","TICKET","TÍTULO","É ASSINANTE?","CLIENTE","RUA","BAIRRO","CIDADE","PLANO","VALOR","ESTADO DA ATIVIDADE","ATIVIDADE CRIADA POR","FEITO","SETOR","SETOR"];
 up.addRow(headers);mesh.addRow(headers);
 for(let i=0;i<analysis.rows.length;i++){
  const r=analysis.rows[i],state=norm(field(r,"estado_atividade")).replace(/\s+/g," ");
  if(["rejeitada","retratada","concluida sem sucesso"].includes(state)||!String(field(r,"ticket")??"").trim())continue;
  const signs=[vendasLesteDestinationTitle(field(r,"titulo")),vendasLesteDestinationTitle(field(r,"subtipo")),vendasLesteDestinationPlan(field(r,"planoservicoextra"))].filter(Boolean),destinations=[...new Set(signs)],dest=destinations.length===1?destinations[0]:decisions[i+2],target=dest==="UP"?up:mesh;
  target.addRow(["",field(r,"ticket"),field(r,"titulo"),"",field(r,"nome_cli"),field(r,"endereco"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"cidade"),field(r,"planoservicoextra"),field(r,"planoservicoextravalor"),field(r,"estado_atividade"),field(r,"atividade_criada_por"),"","",""]);
 }
 for(const ws of [up,mesh]){ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=headers.map((_,i)=>({width:[0,3,4,5,6,7,8,9,10,11].includes(i)?24:18}));}
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:analysis.rows.length,excluidas:analysis.excluidas,semTicket:analysis.semTicket,up:up.rowCount-1,mesh:mesh.rowCount-1,manual:analysis.manual.length};
}

async function generateLestePlay(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"LESTE PLAY",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["atividade_criada_em","ticket","titulo","nome_cli","bairro","cidade","plano","valor_plano","estado_atividade","atividade_criada_por"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const excluded=new Set(["rejeitada","retratada","concluida sem sucesso"]);let excluidas=0,semTicket=0;
 const selected:SourceRow[]=[];
 for(const r of rows){
  if(excluded.has(norm(field(r,"estado_atividade")).replace(/\\s+/g," "))){excluidas++;continue;}
  if(!String(field(r,"ticket")??"").trim()){semTicket++;continue;}
  selected.push(r);
 }
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("PACOTES LESTE PLAY");
 ws.addRow(["DATA","TICKET","TÍTULO","CLIENTE","BAIRRO","CIDADE","PLANO","VALOR","ESTADO DA ATIVIDADE","ATIVIDADE CRIADA POR","SETOR","SETOR"]);
 for(const r of selected){
  ws.addRow([field(r,"atividade_criada_em"),field(r,"ticket"),field(r,"titulo"),field(r,"nome_cli"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"cidade"),field(r,"plano"),field(r,"valor_plano"),field(r,"estado_atividade"),field(r,"atividade_criada_por"),"",""]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=Array.from({length:12},(_,i)=>({width:i===0?16:i===10||i===11?18:24}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,excluidas,semTicket,geradas:selected.length};
}

async function generateVendasCamera(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"VENDAS - CAMERA",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["atividade_criada_em","ticket","titulo","midia","atividade_criada_por","plano","valorcamera","cloudcamera","valorcloud","nome_cli","email","celular","endereco","cidade","bairro","referencia","cep","estado_atividade"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const excluded=new Set(["rejeitada","retratada","concluida sem sucesso"]);let excluidas=0,semTicket=0;const selected:SourceRow[]=[];
 for(const r of rows){
  if(excluded.has(norm(field(r,"estado_atividade")).replace(/\\s+/g," "))){excluidas++;continue;}
  if(!String(field(r,"ticket")??"").trim()){semTicket++;continue;}
  selected.push(r);
 }
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("VENDAS - CAMERA");
 ws.addRow(["CRIADA EM","TICKET","TÍTULO","","FORMA DE CONTATO","ATIVIDADE CRIADA POR","PLANO","VALOR","CLOUD","VALOR","CLIENTE","E-MAIL","CELULAR","RUA","CIDADE","BAIRRO","REFERENCIA","CEP",""]);
 for(const r of selected){
  ws.addRow([field(r,"atividade_criada_em"),field(r,"ticket"),field(r,"titulo"),"",field(r,"midia"),field(r,"atividade_criada_por"),field(r,"plano"),field(r,"valorcamera"),field(r,"cloudcamera"),field(r,"valorcloud"),field(r,"nome_cli"),field(r,"email"),field(r,"celular"),field(r,"endereco"),field(r,"cidade"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"referencia"),field(r,"cep"),""]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=Array.from({length:19},(_,i)=>({width:i===0?20:i===3||i===18?16:23}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,excluidas,semTicket,geradas:selected.length};
}

async function generateUpCloudCamera(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"UP CLOUD - CAMERA",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["atividade_criada_em","ticket","titulo","atividade_criada_por","cloudCamera","valorCloud","nome_cli","email","celular","endereco","cidade","bairro","cep","estado_atividade"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const excludedStates=new Set(["rejeitada","retratada","concluida sem sucesso"]);
 let excluidas=0,semTicket=0;
 const selected:SourceRow[]=[];
 for(const r of rows){
  if(excludedStates.has(norm(field(r,"estado_atividade")).replace(/\\s+/g," "))){excluidas++;continue;}
  if(!String(field(r,"ticket")??"").trim()){semTicket++;continue;}
  selected.push(r);
 }
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("UP CLOUD - CAMERA");
 ws.addRow(["atividade_criada_em","ticket","titulo","","atividade_criada_por","cloudCamera","valorCloud","nome_cli","email","celular","endereco","cidade","bairro","referencia","cep",""]);
 for(const r of selected){
  ws.addRow([field(r,"atividade_criada_em"),field(r,"ticket"),field(r,"titulo"),"",field(r,"atividade_criada_por"),field(r,"cloudCamera"),field(r,"valorCloud"),field(r,"nome_cli"),field(r,"email"),field(r,"celular"),field(r,"endereco"),field(r,"cidade"),String(field(r,"bairro")??"").toLocaleUpperCase("pt-BR"),field(r,"referencia"),field(r,"cep"),""]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=Array.from({length:16},(_,i)=>({width:i===3||i===15?14:22}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,excluidas,semTicket,geradas:selected.length};
}

async function generateVistorias(file:File,importerName:string){
 if(!file.name.toLocaleLowerCase().endsWith(".xlsx"))throw new Error("Selecione um arquivo no formato XLSX.");
 const rows=await readRows(file,"VISTORIAS",0);if(!rows.length)throw new Error("O arquivo não possui registros.");
 const required=["ticket","titulo","subtipo","nome_cli","condominio","endereco","cidade","bairro","referencia","cep","atividade_criada_em","data_preagendamento","periodo","data_visita","tipo_atividade","estado_atividade","atividade_criada_por"];
 const missing=required.filter(h=>headerIndex(rows[0],h)<0);if(missing.length)throw new Error("Colunas obrigatórias ausentes: "+missing.join(", "));
 const excluded=new Set(["rejeitada","retratada","concluida sem sucesso"]);
 const selected=rows.filter(r=>!excluded.has(norm(field(r,"estado_atividade")).replace(/\\s+/g," ")));
 if(!selected.length)throw new Error("Nenhum registro permaneceu após aplicar os filtros de estado.");
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("VISTORIAS");
 const headers=["data","ticket","titulo","subtipo","nome_cli","condominio","endereco","cidade","bairro","referencia","cep","data_preagendamento","periodo","data_visita","tipo_atividade","estado_atividade","atividade_criada_por"];
 ws.addRow(headers);
 for(const r of selected){
  const raw=unwrap(field(r,"atividade_criada_em"));let date:unknown=raw;
  if(raw instanceof Date&&!isNaN(raw.getTime()))date=new Date(raw.getFullYear(),raw.getMonth(),raw.getDate());
  else if(typeof raw==="string"){const m=raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);if(m)date=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));}
  ws.addRow([date,field(r,"ticket"),field(r,"titulo"),field(r,"subtipo"),field(r,"nome_cli"),field(r,"condominio"),field(r,"endereco"),field(r,"cidade"),field(r,"bairro"),field(r,"referencia"),field(r,"cep"),field(r,"data_preagendamento"),field(r,"periodo"),field(r,"data_visita"),field(r,"tipo_atividade"),field(r,"estado_atividade"),field(r,"atividade_criada_por")]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=headers.map(()=>({width:22}));
 const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:rows.length,excluidas:rows.length-selected.length,geradas:selected.length};
}

async function generateRetirada(files:File[],importerName:string){
 if(files.length!==3||files.some(f=>!f.name.toLocaleLowerCase().endsWith(".xlsx")))throw new Error("Selecione os três arquivos XLSX: AGENDADAS, CRIADAS DO DIA e DEMANDA DO DIA.");
 const sources=["AGENDADAS","CRIADAS DO DIA","DEMANDA DO DIA"];
 const all=(await Promise.all(files.map((f,i)=>readRows(f,sources[i],i)))).flat();
 const completed=all.filter(r=>norm(field(r,"estado_atividade"))==="concluida com sucesso");
 const unique=new Map<string,SourceRow>();
 for(const row of completed){
  const key=JSON.stringify(["ticket","titulo","codcli","nome_cli"].map(k=>text(field(row,k))));
  const previous=unique.get(key);
  if(!previous||dateValue(field(row,"atividade_modificada_em"))>dateValue(field(previous,"atividade_modificada_em")))unique.set(key,row);
 }
 const rows=[...unique.values()].sort((a,b)=>a.order-b.order);
 const first=(names:string[])=>{for(const row of all)for(const name of names){if(headerIndex(row,name)>=0)return name;}return names[0];};
 const hDate=first(["atividade_modificada_em"]),hTicket=first(["ticket"]),hTitle=first(["titulo"]),hCode=first(["codcli"]),hClient=first(["nome_cli","nome_cliente"]),hCity=first(["cidade"]),hDistrict=first(["bairro"]),hOnu=first(["equipamento_onu","equipamento_onu_removida"]),hCreator=first(["atividade_criada_por"]);
 const routerHeaders=Array.from({length:3},(_,i)=>{for(const row of all){const names=row.headers.filter(h=>norm(h)==="equipamento outro removido"||norm(h)==="equipamento outro");if(names[i])return names[i];}return "equipamento_outro_removido";});
 const headers=[hDate,hTicket,hTitle,hCode,hClient,hCity,hDistrict,hOnu,hOnu,...routerHeaders.flatMap(h=>[h,h]),hCreator];
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("Retirada de Equipamentos");
 ws.addRow(headers);
 for(const r of rows){
  const [onu,onuSerial]=equipment(fieldAny(r,["equipamento_onu","equipamento_onu_removida"]));
  const routers:string[]=[];
  for(const name of ["equipamento_outro_removido","equipamento_outro"]){for(let i=0;i<r.headers.length;i++)if(norm(r.headers[i])===norm(name)){const v=r.values[i];if(String(v??"").trim())routers.push(String(v));}}
  const routerParts=routers.slice(0,3).map(equipment);while(routerParts.length<3)routerParts.push(["",""]);
  ws.addRow([field(r,"atividade_modificada_em"),field(r,"ticket"),field(r,"titulo"),field(r,"codcli"),fieldAny(r,["nome_cli","nome_cliente"]),field(r,"cidade"),field(r,"bairro"),onu,onuSerial,...routerParts.flat(),field(r,"atividade_criada_por")]);
 }
 ws.getRow(1).font={bold:true};ws.views=[{state:"frozen",ySplit:1}];ws.columns=headers.map(()=>({width:22}));
 const buffer=await wb.xlsx.writeBuffer();const blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
 const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=consolidatedFileName(importerName);a.click();URL.revokeObjectURL(url);
 return {lidas:all.length,concluidas:completed.length,geradas:rows.length,duplicadas:completed.length-rows.length};
}
export default function ImportadoresPanel({perfilId,perfis,canManage,mode="access",tarefas=[]}:{perfilId:string;perfis:any[];canManage:boolean;mode?:"access"|"manage";tarefas?:any[]}){
 const [catalog,setCatalog]=useState<Catalog>(EMPTY),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [editing,setEditing]=useState<string|null>(null),[name,setName]=useState(""),[description,setDescription]=useState(""),[icon,setIcon]=useState("📦"),[profiles,setProfiles]=useState<string[]>([]),[taskId,setTaskId]=useState("");
 const [files,setFiles]=useState<(File|null)[]>([null,null,null]),[processing,setProcessing]=useState(false),[selectedImporter,setSelectedImporter]=useState<string|null>(null);
 async function load(){setLoading(true);try{const {db}=requireFirebase();const snap=await getDoc(doc(db,"sharedImporters","current"));if(snap.exists()){const d=snap.data();const current=Array.isArray(d.importadores)?d.importadores:[];setCatalog({schemaVersion:1,importadores:[...current,...(!current.some((x:any)=>x.id==="tma-aprovacao")?[{...TMA_PILOT,ordem:current.length}]:[]),...(!current.some((x:any)=>x.id==="vistorias")?[{...VISTORIAS_PILOT,ordem:current.length+(current.some((x:any)=>x.id==="tma-aprovacao")?0:1)}]:[]),...(!current.some((x:any)=>x.id==="feitos-ligacao-cto")?[{...CTO_PILOT,ordem:current.length+2}]:[]),...(!current.some((x:any)=>x.id==="up-cloud-camera")?[{...UPCLOUD_PILOT,ordem:current.length+3}]:[]),...(!current.some((x:any)=>x.id==="vendas-leste-up-mesh")?[{...VENDAS_LESTE_PILOT,ordem:current.length+4}]:[]),...(!current.some((x:any)=>x.id==="feitos-leste-up-mesh")?[{...FEITOS_LESTE_PILOT,ordem:current.length+5}]:[]),...(!current.some((x:any)=>x.id==="leste-play")?[{...LESTE_PLAY_PILOT,ordem:current.length+6}]:[]),...(!current.some((x:any)=>x.id==="vendas-camera")?[{...VENDAS_CAMERA_PILOT,ordem:current.length+7}]:[])]});}else setCatalog(EMPTY);}catch(e){setError(e instanceof Error?e.message:"NÃO FOI POSSÍVEL CARREGAR O CATÁLOGO.");}finally{setLoading(false);}}
 useEffect(()=>{void load();},[]);
 async function persist(next:Catalog){setSaving(true);setError("");setMessage("");try{const {db,auth}=requireFirebase();if(!auth.currentUser)throw new Error("SESSÃO NÃO AUTENTICADA.");await setDoc(doc(db,"sharedImporters","current"),{...next,updatedAt:serverTimestamp(),updatedByUid:auth.currentUser.uid});setCatalog(next);setMessage("CATÁLOGO DE IMPORTADORES SALVO.");return true;}catch(e){setError(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR O CATÁLOGO.");return false;}finally{setSaving(false);}}
 function edit(item:Importer){setEditing(item.id);setName(item.nome);setDescription(item.descricao);setIcon(item.icone);setProfiles([...item.perfis]);setTaskId(item.tarefaId??"");}
 async function save(){if(!name.trim()||profiles.length===0){setError("INFORME O NOME E PELO MENOS UM PERFIL AUTORIZADO.");return;}const old=catalog.importadores.find(x=>x.id===editing);const item:Importer={id:editing??makeId(),nome:name.trim(),descricao:description.trim(),icone:icon.trim()||"📦",perfis:profiles,ordem:old?.ordem??catalog.importadores.length,ativo:true,tarefaId:taskId||undefined};if(await persist({...catalog,importadores:old?catalog.importadores.map(x=>x.id===item.id?item:x):[...catalog.importadores,item]})){setEditing(null);setName("");setDescription("");setProfiles([]);setTaskId("");}}
 async function move(item:Importer,delta:number){const sorted=[...catalog.importadores].sort((a,b)=>a.ordem-b.ordem),i=sorted.findIndex(x=>x.id===item.id),j=i+delta;if(j<0||j>=sorted.length)return;[sorted[i],sorted[j]]=[sorted[j],sorted[i]];await persist({...catalog,importadores:sorted.map((x,index)=>({...x,ordem:index}))});}
 const visible=useMemo(()=>catalog.importadores.filter(x=>x.ativo&&(perfilId==="GERAL"?x.perfis.length>0:x.perfis.includes(perfilId))).sort((a,b)=>a.ordem-b.ordem),[catalog,perfilId]);
 async function run(){setError("");setMessage("");setProcessing(true);try{const importer=catalog.importadores.find(x=>x.id===selectedImporter);if(selectedImporter==="tma-aprovacao"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateTmaAprovacao(files[0],importer?.nome??"TMA APROVAÇÃO");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelos filtros: ${result.excluidas}; registros exportados: ${result.geradas}.`);}else if(selectedImporter==="vistorias"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateVistorias(files[0],importer?.nome??"VISTORIAS");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelos filtros: ${result.excluidas}; registros exportados: ${result.geradas}.`);}else if(selectedImporter==="feitos-ligacao-cto"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateFeitosLigacaoCto(files[0],importer?.nome??"FEITOS - LIGAÇÃO CTO");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; registros exportados: ${result.geradas}.`);}else if(selectedImporter==="up-cloud-camera"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateUpCloudCamera(files[0],importer?.nome??"UP CLOUD - CAMERA");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}else if(selectedImporter==="vendas-leste-up-mesh"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateVendasLeste(files[0],importer?.nome??"VENDAS - LESTE UP E ALUGUEL MESH");setMessage(`ARQUIVO GERADO COM DUAS ABAS. Lidos: ${result.lidas}; excluídos: ${result.excluidas}; sem ticket: ${result.semTicket}; VENDAS - UP: ${result.up}; VENDAS - ALUGUEL MESH: ${result.mesh}; decisões manuais: ${result.manual}.`);}else if(selectedImporter==="feitos-leste-up-mesh"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateFeitosLeste(files[0],importer?.nome??"FEITOS - LESTE UP E ALUGUEL MESH");setMessage(`ARQUIVO GERADO COM DUAS ABAS. Lidos: ${result.lidas}; excluídos por estado: ${result.excluidas}; sem ticket: ${result.semTicket}; FEITOS - UP: ${result.up}; FEITOS - ALUGUEL MESH: ${result.mesh}; decisões manuais: ${result.manual}.`);}else if(selectedImporter==="leste-play"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateLestePlay(files[0],importer?.nome??"LESTE PLAY");setMessage(`ARQUIVO GERADO. Lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}else if(selectedImporter==="vendas-camera"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");const result=await generateVendasCamera(files[0],importer?.nome??"VENDAS - CAMERA");setMessage(`ARQUIVO GERADO. Lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}else{if(files.some(f=>!f))throw new Error("Selecione os três arquivos antes de processar.");const result=await generateRetirada(files as File[],importer?.nome??"Retirada de Equipamentos");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; concluídos: ${result.concluidas}; duplicados removidos: ${result.duplicadas}; registros exportados: ${result.geradas}.`);}}catch(e){setError(e instanceof Error?e.message:"FALHA AO PROCESSAR OS ARQUIVOS.");}finally{setProcessing(false);}}
 return <section className="spreadsheets-workspace">
  {mode==="access"&&<div className="workspace-intro"><h2>Importadores</h2><p>Selecione uma ferramenta, envie os arquivos de origem e gere a planilha consolidada.</p></div>}
  {loading?<p>CARREGANDO IMPORTADORES…</p>:null}{error&&<p className="system-message">{error}</p>}
  {mode==="access"&&<div className="importers-launcher-grid">{visible.map(item=><button type="button" className="importer-launcher" key={item.id} onClick={()=>{setError("");setMessage("");setFiles([null,null,null]);setSelectedImporter(item.id);}}><span className="importer-launcher-icon">{item.icone}</span><span className="importer-launcher-name">{item.nome}</span><span className="importer-launcher-description">{item.descricao}</span></button>)}</div>}
  {mode==="access"&&selectedImporter==="tma-aprovacao"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="tma-importer-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="tma-importer-title">⏱️ TMA APROVAÇÃO</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="vistorias"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="vistorias-importer-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="vistorias-importer-title">🔎 VISTORIAS</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="feitos-ligacao-cto"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="cto-importer-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="cto-importer-title">🔌 FEITOS - LIGAÇÃO CTO</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="feitos-leste-up-mesh"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="feitos-leste-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="feitos-leste-title">✅ FEITOS - LESTE UP E ALUGUEL MESH</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
    {mode==="access"&&selectedImporter==="vendas-leste-up-mesh"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="vendas-leste-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="vendas-leste-title">🛍️ VENDAS - LESTE UP E ALUGUEL MESH</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="up-cloud-camera"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="upcloud-importer-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="upcloud-importer-title">☁️ UP CLOUD - CAMERA</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="leste-play"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="leste-play-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="leste-play-title">▶️ LESTE PLAY</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="vendas-camera"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="vendas-camera-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="vendas-camera-title">📷 VENDAS - CAMERA</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list"><label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label></div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||!files[0]} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&selectedImporter==="retirada-equipamentos"&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelectedImporter(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="importer-modal-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="importer-modal-title">📦 Retirada de Equipamentos</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelectedImporter(null)}>×</button></header><div className="importer-file-list">{["AGENDADAS","CRIADAS DO DIA","DEMANDA DO DIA"].map((label,i)=><label className="importer-file-field" key={label}><span>{label}</span><input type="file" accept=".xlsx" onChange={e=>setFiles(old=>old.map((f,j)=>j===i?e.target.files?.[0]??null:f))}/>{files[i]&&<small>{files[i]?.name}</small>}</label>)}</div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelectedImporter(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||files.some(f=>!f)} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}
  {mode==="access"&&!loading&&visible.length===0&&<p className="empty-obligations">Não há importadores vinculados a este perfil.</p>}
  {mode==="manage"&&canManage&&<section className="spreadsheet-admin card"><div className="spreadsheet-admin-head"><div><h3>GERENCIAR IMPORTADORES</h3><p>Defina os perfis autorizados e a ordem de exibição dos importadores.</p></div></div><div className="spreadsheet-managed-list"><h4>CATÁLOGO</h4>{[...catalog.importadores].sort((a,b)=>a.ordem-b.ordem).map((item,i)=><div className="spreadsheet-admin-row" key={item.id}><span>{item.icone} {item.nome}<small> — {(item.perfis??[]).map(id=>perfis.find(p=>p.id===id)?.nome??id).join(", ")||"SEM PERFIS"}</small></span><button disabled={i===0||saving} onClick={()=>void move(item,-1)}>↑</button><button disabled={i===catalog.importadores.length-1||saving} onClick={()=>void move(item,1)}>↓</button><button onClick={()=>edit(item)}>EDITAR</button></div>)}</div>{editing&&<div className="spreadsheet-group-form"><h4>EDITAR IMPORTADOR</h4><label>NOME<input value={name} onChange={e=>setName(e.target.value)}/></label><label>DESCRIÇÃO<input value={description} onChange={e=>setDescription(e.target.value)}/></label><label>ÍCONE<input value={icon} onChange={e=>setIcon(e.target.value)} maxLength={4}/></label><h4>TAREFA VINCULADA</h4><label className="importer-task-select">TAREFA<select value={taskId} onChange={e=>setTaskId(e.target.value)}><option value="">NENHUMA TAREFA</option>{tarefas.filter((t:any)=>t.ativo).map((t:any)=><option key={t.id} value={t.id}>{t.nome}</option>)}</select></label><p className="id-note">A tarefa selecionada receberá um botão IMPORTAR no cartão do Expediente.</p><h4>PERFIS AUTORIZADOS</h4><div className="spreadsheet-profile-list">{perfis.filter(p=>p.ativo).map(p=><label key={p.id}><input type="checkbox" checked={profiles.includes(p.id)} onChange={e=>setProfiles(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/>{p.nome}</label>)}</div><button disabled={saving} onClick={()=>void save()}>{saving?"SALVANDO…":"SALVAR"}</button><button onClick={()=>setEditing(null)}>CANCELAR</button></div>}</section>}
  {message&&<p className="system-message">{message}</p>}
 </section>;
}

export function TaskImporterButton({taskId,perfilId}:{taskId:string;perfilId:string}){
 const [items,setItems]=useState<Importer[]>([]),[selected,setSelected]=useState<Importer|null>(null),[files,setFiles]=useState<(File|null)[]>([null,null,null]),[processing,setProcessing]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 useEffect(()=>{let alive=true;void (async()=>{try{const {db}=requireFirebase();const snap=await getDoc(doc(db,"sharedImporters","current"));if(alive&&snap.exists()){const d=snap.data();const current=Array.isArray(d.importadores)?d.importadores:[];setItems([...current,...(!current.some((x:any)=>x.id==="tma-aprovacao")?[{...TMA_PILOT,ordem:current.length}]:[]),...(!current.some((x:any)=>x.id==="vistorias")?[{...VISTORIAS_PILOT,ordem:current.length+(current.some((x:any)=>x.id==="tma-aprovacao")?0:1)}]:[]),...(!current.some((x:any)=>x.id==="feitos-ligacao-cto")?[{...CTO_PILOT,ordem:current.length+2}]:[]),...(!current.some((x:any)=>x.id==="up-cloud-camera")?[{...UPCLOUD_PILOT,ordem:current.length+3}]:[]),...(!current.some((x:any)=>x.id==="feitos-leste-up-mesh")?[{...FEITOS_LESTE_PILOT,ordem:current.length+5}]:[]),...(!current.some((x:any)=>x.id==="leste-play")?[{...LESTE_PLAY_PILOT,ordem:current.length+6}]:[]),...(!current.some((x:any)=>x.id==="vendas-camera")?[{...VENDAS_CAMERA_PILOT,ordem:current.length+7}]:[])]);}}catch{/* Catálogo indisponível: não exibe ação */}})();return()=>{alive=false};},[]);
 const item=items.find(x=>x.ativo&&x.tarefaId===taskId&&(perfilId==="GERAL"?x.perfis.length>0:x.perfis.includes(perfilId)));
 if(!item)return null;
 async function run(){setError("");setMessage("");setProcessing(true);try{if(selected?.id==="tma-aprovacao"||selected?.id==="vistorias"||selected?.id==="feitos-ligacao-cto"||selected?.id==="up-cloud-camera"||selected?.id==="vendas-leste-up-mesh"||selected?.id==="feitos-leste-up-mesh"||selected?.id==="leste-play"||selected?.id==="vendas-camera"){if(!files[0])throw new Error("Selecione o arquivo XLSX.");if(selected.id==="tma-aprovacao"){const result=await generateTmaAprovacao(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelos filtros: ${result.excluidas}; registros exportados: ${result.geradas}.`);}else if(selected.id==="vistorias"){const result=await generateVistorias(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelos filtros: ${result.excluidas}; registros exportados: ${result.geradas}.`);}else if(selected.id==="feitos-ligacao-cto"){const result=await generateFeitosLigacaoCto(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; registros exportados: ${result.geradas}.`);}else if(selected.id==="up-cloud-camera"){const result=await generateUpCloudCamera(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}else if(selected.id==="vendas-leste-up-mesh"){const result=await generateVendasLeste(files[0],selected.nome);setMessage(`ARQUIVO GERADO COM DUAS ABAS. Lidos: ${result.lidas}; excluídos: ${result.excluidas}; sem ticket: ${result.semTicket}; VENDAS - UP: ${result.up}; VENDAS - ALUGUEL MESH: ${result.mesh}; decisões manuais: ${result.manual}.`);}else if(selected.id==="feitos-leste-up-mesh"){const result=await generateFeitosLeste(files[0],selected.nome);setMessage(`ARQUIVO GERADO COM DUAS ABAS. Lidos: ${result.lidas}; excluídos por estado: ${result.excluidas}; sem ticket: ${result.semTicket}; FEITOS - UP: ${result.up}; FEITOS - ALUGUEL MESH: ${result.mesh}; decisões manuais: ${result.manual}.`);}else if(selected.id==="leste-play"){const result=await generateLestePlay(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}else{const result=await generateVendasCamera(files[0],selected.nome);setMessage(`ARQUIVO GERADO. Lidos: ${result.lidas}; excluídos pelo estado: ${result.excluidas}; sem ticket: ${result.semTicket}; registros exportados: ${result.geradas}.`);}}else{if(files.some(f=>!f))throw new Error("Selecione os três arquivos antes de processar.");const result=await generateRetirada(files as File[],selected?.nome??"Retirada de Equipamentos");setMessage(`ARQUIVO GERADO. Registros lidos: ${result.lidas}; concluídos: ${result.concluidas}; duplicados removidos: ${result.duplicadas}; registros exportados: ${result.geradas}.`);}}catch(e){setError(e instanceof Error?e.message:"FALHA AO PROCESSAR OS ARQUIVOS.");}finally{setProcessing(false);}}
 return <><button type="button" className="importer-task-button" onClick={e=>{e.stopPropagation();setFiles([null,null,null]);setError("");setMessage("");setSelected(item);}}>IMPORTAR</button>{selected&&<div className="modal-backdrop importer-modal-backdrop" onClick={()=>{if(!processing)setSelected(null);}}><section className="day-modal importer-modal" role="dialog" aria-modal="true" aria-labelledby="task-importer-title" onClick={e=>e.stopPropagation()}><header className="modal-head"><div><h2 id="task-importer-title">{selected.icone} {selected.nome}</h2><p>{IMPORTER_POPUP_INSTRUCTION}</p></div><button type="button" aria-label="Fechar" disabled={processing} onClick={()=>setSelected(null)}>×</button></header><div className="importer-file-list">{selected.id==="vistorias"||selected.id==="tma-aprovacao"||selected.id==="feitos-ligacao-cto"||selected.id==="up-cloud-camera"||selected.id==="vendas-leste-up-mesh"||selected.id==="feitos-leste-up-mesh"?<label className="importer-file-field"><span>ARQUIVO XLSX</span><input type="file" accept=".xlsx" onChange={e=>setFiles([e.target.files?.[0]??null,null,null])}/>{files[0]&&<small>{files[0].name}</small>}</label>:["AGENDADAS","CRIADAS DO DIA","DEMANDA DO DIA"].map((label,i)=><label className="importer-file-field" key={label}><span>{label}</span><input type="file" accept=".xlsx" onChange={e=>setFiles(old=>old.map((f,j)=>j===i?e.target.files?.[0]??null:f))}/>{files[i]&&<small>{files[i]?.name}</small>}</label>)}</div>{error&&<p className="system-message">{error}</p>}{message&&<p className="system-message">{message}</p>}<footer className="modal-actions"><button type="button" disabled={processing} onClick={()=>setSelected(null)}>FECHAR</button><button type="button" className="primary" disabled={processing||(selected.id==="vistorias"||selected.id==="tma-aprovacao"||selected.id==="feitos-ligacao-cto"||selected.id==="up-cloud-camera"||selected.id==="vendas-leste-up-mesh"||selected.id==="feitos-leste-up-mesh"?!files[0]:files.some(f=>!f))} onClick={()=>void run()}>{processing?"PROCESSANDO…":"EXECUTAR IMPORTAÇÃO"}</button></footer></section></div>}</>;
}
