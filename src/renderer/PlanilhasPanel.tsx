import { useEffect, useMemo, useState } from "react";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { requireFirebase } from "../web/firebaseClient";

type Group = { id:string; nome:string; icone:string; ordem:number };
type Sheet = { id:string; nome:string; url:string; icone:string; grupoId:string; perfis:string[]; ordem:number; ativo:boolean };
type Catalog = { schemaVersion:1; grupos:Group[]; planilhas:Sheet[] };

const EMPTY:Catalog={schemaVersion:1,grupos:[],planilhas:[]};
const makeId=()=>globalThis.crypto?.randomUUID?.()??`item-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
const validUrl=(value:string)=>{try{const u=new URL(value);return u.protocol==="https:"||u.protocol==="http:";}catch{return false;}};

export default function PlanilhasPanel({perfilId,perfis,canManage,mode="access"}:{perfilId:string;perfis:any[];canManage:boolean;mode?:"access"|"manage"}){
 const [catalog,setCatalog]=useState<Catalog>(EMPTY);
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const [groupName,setGroupName]=useState("");
 const [groupIcon,setGroupIcon]=useState("📁");
 const [editingGroup,setEditingGroup]=useState<string|null>(null);
 const [sheetId,setSheetId]=useState<string|null>(null);
 const [sheetName,setSheetName]=useState("");
 const [sheetUrl,setSheetUrl]=useState("");
 const [sheetIcon,setSheetIcon]=useState("📊");
 const [sheetGroup,setSheetGroup]=useState("");
 const [sheetProfiles,setSheetProfiles]=useState<string[]>([]);
 const [showEditor,setShowEditor]=useState(false);
 const [searchTerm,setSearchTerm]=useState("");

 async function load(){
  setLoading(true);setError("");
  try{const {db}=requireFirebase();const snap=await getDoc(doc(db,"sharedSpreadsheets","current"));if(snap.exists()){const d=snap.data();setCatalog({schemaVersion:1,grupos:Array.isArray(d.grupos)?d.grupos:[],planilhas:Array.isArray(d.planilhas)?d.planilhas:[]});}else setCatalog(EMPTY);}
  catch(e){setError(e instanceof Error?e.message:"NÃO FOI POSSÍVEL CARREGAR AS PLANILHAS.");}
  finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[]);
 async function persist(next:Catalog):Promise<boolean>{
  setSaving(true);setError("");setMessage("");
  try{const {db,auth}=requireFirebase();if(!auth.currentUser)throw new Error("SESSÃO NÃO AUTENTICADA.");await setDoc(doc(db,"sharedSpreadsheets","current"),{...next,updatedAt:serverTimestamp(),updatedByUid:auth.currentUser.uid});setCatalog(next);setMessage("CATÁLOGO DE PLANILHAS SALVO.");return true;}
  catch(e){setError(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR O CATÁLOGO.");return false;}
  finally{setSaving(false);}
 }
 function resetSheet(){setSheetId(null);setSheetName("");setSheetUrl("");setSheetIcon("📊");setSheetGroup(catalog.grupos[0]?.id??"");setSheetProfiles([]);setShowEditor(true);}
 function editSheet(s:Sheet){setSheetId(s.id);setSheetName(s.nome);setSheetUrl(s.url);setSheetIcon(s.icone||"📊");setSheetGroup(s.grupoId);setSheetProfiles([...s.perfis]);setShowEditor(true);}
 async function saveSheet(){
  if(!sheetName.trim()||(sheetUrl.trim()&&!validUrl(sheetUrl.trim()))||!sheetGroup||sheetProfiles.length===0){setError("INFORME NOME, GRUPO E PELO MENOS UM PERFIL. SE PREENCHER A URL, UTILIZE UM ENDEREÇO HTTP(S) VÁLIDO.");return;}
  const item:Sheet={id:sheetId??makeId(),nome:sheetName.trim(),url:sheetUrl.trim(),icone:sheetIcon.trim()||"📊",grupoId:sheetGroup,perfis:sheetProfiles,ordem:sheetId?(catalog.planilhas.find(x=>x.id===sheetId)?.ordem??catalog.planilhas.length):catalog.planilhas.length,ativo:true};
  const next={...catalog,planilhas:sheetId?catalog.planilhas.map(x=>x.id===sheetId?item:x):[...catalog.planilhas,item]};
  const saved=await persist(next);if(saved){setShowEditor(false);setSheetId(null);}
 }
 async function deleteSheet(id:string){if(!window.confirm("Excluir este atalho de planilha?"))return;await persist({...catalog,planilhas:catalog.planilhas.filter(x=>x.id!==id)});}
 async function saveGroup(){
  if(!groupName.trim()){setError("INFORME O NOME DO GRUPO.");return;}
  const item:Group={id:editingGroup??makeId(),nome:groupName.trim(),icone:groupIcon.trim()||"📁",ordem:editingGroup?(catalog.grupos.find(x=>x.id===editingGroup)?.ordem??0):catalog.grupos.length};
  const saved=await persist({...catalog,grupos:editingGroup?catalog.grupos.map(x=>x.id===editingGroup?item:x):[...catalog.grupos,item]});
  if(saved){setGroupName("");setGroupIcon("📁");setEditingGroup(null);}
 }
 async function deleteGroup(id:string){
  if(catalog.planilhas.some(s=>s.grupoId===id)){setError("MOVA ou exclua as planilhas deste grupo antes de removê-lo.");return;}
  if(!window.confirm("Excluir este grupo?"))return;
  await persist({...catalog,grupos:catalog.grupos.filter(g=>g.id!==id)});
 }
 const visibleSheets=useMemo(()=>catalog.planilhas.filter(s=>s.ativo&& (perfilId==="GERAL"?s.perfis.length>0:s.perfis.includes(perfilId))),[catalog,perfilId]);
 const groups=catalog.grupos.slice().sort((a,b)=>a.ordem-b.ordem);
 const normalizedSearch=searchTerm.trim().toLocaleLowerCase("pt-BR");
 const filteredSheets=useMemo(()=>visibleSheets.filter(item=>{
  if(!normalizedSearch)return true;
  const groupName=catalog.grupos.find(group=>group.id===item.grupoId)?.nome??"";
  return item.nome.toLocaleLowerCase("pt-BR").includes(normalizedSearch)||groupName.toLocaleLowerCase("pt-BR").includes(normalizedSearch);
 }),[visibleSheets,catalog.grupos,normalizedSearch]);
 return <section className="spreadsheets-workspace">
  {mode==="access"&&<div className="workspace-intro"><h2>Arquivos</h2><p>Acesso rápido aos arquivos disponíveis.</p><div className="files-search"><span aria-hidden="true">⌕</span><input type="search" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="Pesquisar arquivos..." aria-label="Pesquisar arquivos"/></div></div>}
  {loading?<p>CARREGANDO PLANILHAS…</p>:error&&<p className="system-message">{error}</p>}
  {mode==="access"&&!loading&&(!perfilId||perfilId==="")?<p>Selecione um perfil no Expediente para visualizar os atalhos correspondentes.</p>:null}
  {mode==="access"&&!loading&&perfilId&&groups.map(g=>{const items=filteredSheets.filter(s=>s.grupoId===g.id).sort((a,b)=>a.ordem-b.ordem);if(!items.length)return null;return <section className="spreadsheet-group" key={g.id}><h3><span>{g.icone||"📁"}</span>{g.nome}</h3><div className="spreadsheet-grid">{items.map(s=><div className="spreadsheet-card" key={s.id}>{s.url?<a href={s.url} target="_blank" rel="noopener noreferrer"><span className="spreadsheet-card-icon">{s.icone||"📊"}</span><strong>{s.nome}</strong><span className="spreadsheet-card-arrow">›</span></a>:<div className="spreadsheet-card-link-pending"><span className="spreadsheet-card-icon">{s.icone||"📊"}</span><strong>{s.nome}</strong></div>}</div>)}</div></section>;})}
  {mode==="access"&&!loading&&perfilId&&visibleSheets.length===0&&<p className="empty-obligations">Não há arquivos vinculados a este perfil.</p>}
  {mode==="access"&&!loading&&perfilId&&visibleSheets.length>0&&filteredSheets.length===0&&<p className="empty-obligations">Nenhum arquivo encontrado para “{searchTerm}”.</p>}
  {mode==="manage"&&canManage&&<section className="spreadsheet-admin card"><div className="spreadsheet-admin-head"><div><h3>GERENCIAR PLANILHAS</h3><p>Administradores e Supervisores podem organizar grupos, links e perfis autorizados.</p></div><button className="primary" onClick={resetSheet}>NOVA PLANILHA</button></div>
   <div className="spreadsheet-group-form"><h4>{editingGroup?"EDITAR GRUPO":"NOVO GRUPO"}</h4><input aria-label="Ícone do grupo" value={groupIcon} onChange={e=>setGroupIcon(e.target.value)} maxLength={4}/><input aria-label="Nome do grupo" placeholder="Nome do grupo" value={groupName} onChange={e=>setGroupName(e.target.value)}/><button onClick={()=>void saveGroup()} disabled={saving}>SALVAR GRUPO</button>{editingGroup&&<button onClick={()=>{setEditingGroup(null);setGroupName("");setGroupIcon("📁")}}>CANCELAR</button>}</div>
   {groups.map(g=><div className="spreadsheet-admin-row" key={g.id}><span>{g.icone} {g.nome}</span><button onClick={()=>{setEditingGroup(g.id);setGroupName(g.nome);setGroupIcon(g.icone)}}>EDITAR GRUPO</button><button onClick={()=>void deleteGroup(g.id)}>EXCLUIR GRUPO</button></div>)}
   <div className="spreadsheet-managed-list"><h4>PLANILHAS CADASTRADAS</h4>{catalog.planilhas.length===0?<p className="id-note">NENHUMA PLANILHA CADASTRADA.</p>:catalog.planilhas.slice().sort((a,b)=>a.ordem-b.ordem).map(item=><div className="spreadsheet-admin-row" key={item.id}><span>{item.icone||"📊"} {item.nome} <small>— {item.url?"COM LINK":"SEM LINK"} · {groups.find(g=>g.id===item.grupoId)?.nome??"SEM GRUPO"} · {(item.perfis??[]).map(id=>perfis.find(p=>p.id===id)?.nome??id).join(", ")}</small></span><button onClick={()=>editSheet(item)}>EDITAR</button><button onClick={()=>void deleteSheet(item.id)}>EXCLUIR</button></div>)}</div>
  </section>}
  {showEditor&&canManage&&<div className="modal-backdrop"><section className="day-modal spreadsheet-editor" role="dialog" aria-modal="true"><div className="modal-head"><h2>{sheetId?"EDITAR PLANILHA":"NOVA PLANILHA"}</h2><button onClick={()=>setShowEditor(false)}>✕</button></div><label>NOME<input value={sheetName} onChange={e=>setSheetName(e.target.value)}/></label><label>URL DA PLANILHA<input type="url" value={sheetUrl} onChange={e=>setSheetUrl(e.target.value)} placeholder="Opcional — https://docs.google.com/spreadsheets/..."/></label><label>ÍCONE (EMOJI)<input value={sheetIcon} onChange={e=>setSheetIcon(e.target.value)} maxLength={4}/></label><label>GRUPO<select value={sheetGroup} onChange={e=>setSheetGroup(e.target.value)}><option value="">SELECIONE</option>{groups.map(g=><option key={g.id} value={g.id}>{g.nome}</option>)}</select></label><h4>PERFIS AUTORIZADOS</h4><div className="spreadsheet-profile-list">{perfis.filter(p=>p.ativo).map(p=><label key={p.id}><input type="checkbox" checked={sheetProfiles.includes(p.id)} onChange={e=>setSheetProfiles(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/>{p.nome}</label>)}</div><div className="modal-actions"><button onClick={()=>setShowEditor(false)}>CANCELAR</button><button className="conclude" disabled={saving} onClick={()=>void saveSheet()}>{saving?"SALVANDO…":"SALVAR PLANILHA"}</button></div></section></div>}
  {message&&<p className="system-message">{message}</p>}
 </section>;
}
