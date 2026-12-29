import { Component, StrictMode, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import ConfigurationPanel from "./ConfigurationPanel";
import PlanilhasPanel from "./PlanilhasPanel";
import ImportadoresPanel, { TaskImporterButton } from "./ImportadoresPanel";
import RoteiroEditor from "./RoteiroEditor";
import AttachmentPanel from "./AttachmentPanel";
import FirebaseAdminPanel from "./FirebaseAdminPanel";
import MaintenancePanel from "./MaintenancePanel";
import PromotionPanel from "./PromotionPanel";
import DelinquencyPanel from "./DelinquencyPanel";
import AtendimentosPanel from "./AtendimentosPanel";
import AttendanceRowsList from "./AttendanceRowsList";
import SupervisaoPanel from "./SupervisaoPanel";
import AvisosPanel from "./AvisosPanel";
import MyHistoryPanel from "./MyHistoryPanel";
import { loadOverviewNoticeAccess, type OverviewNoticeId } from "../web/overviewNoticesAccess";
import { loadNotificationPreferences, subscribeSharedNotifications, type NotificationPreferences, type SharedNotification } from "../web/firebaseNotificationService";
import { installWebBridge } from "../web/webBridge";

installWebBridge();

interface Bridge {
  firebase: { signIn: () => Promise<any>; restoreSession: () => Promise<any>; observeAccess: (callback:(result:any)=>void, onError?:(error:Error)=>void)=>()=>void; signOut: () => Promise<void>; loadThemePreference: () => Promise<"corporate-light" | "corporate-dark" | "elegant-light" | "midnight-blue" | "midnight-violet" | "blue-light" | "system">; saveThemePreference: (theme:"corporate-light" | "corporate-dark" | "elegant-light" | "midnight-blue" | "midnight-violet" | "blue-light" | "system") => Promise<void>; loadAttendancePreferences: () => Promise<{ canal: string; tipo: string; resolvido: string; ordemCampos: string[] }>; saveAttendancePreferences: (value: { canal: string; tipo: string; resolvido: string }) => Promise<void>; loadAttendanceFieldOrder: () => Promise<string[]>; saveAttendanceFieldOrder: (order: string[]) => Promise<void>; listAttendanceSubtypes: () => Promise<{id:string;name:string}[]>; ensureAttendanceSubtype: (name:string) => Promise<string>; listAttendanceSubtypeCatalog: () => Promise<{id:string;name:string;active:boolean}[]>; deactivateAttendanceSubtype: (id:string) => Promise<void>; loadAttendanceMotives: () => Promise<string[]>; saveAttendanceMotives: (items:string[]) => Promise<void>; readHistory: (historyId:string) => Promise<any>; workflow: any };
}
declare global { interface Window { controleDiario: Bridge } }

function brazilTodayParts() { const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()); const part = (type: string) => parts.find(p => p.type === type)?.value ?? "0"; return { year: Number(part("year")), month: Number(part("month")), day: Number(part("day")) }; }
function today() { const { year, month, day } = brazilTodayParts(); return dateFromParts(year, month, day); }
function brDate(value: string) { const [y,m,d] = value.split("-"); return `${d}/${m}/${y}`; }
function dateFromParts(y:number,m:number,d:number) { return `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`; }


function normalizeTaskCreationText(value:string){return String(value??"").replaceAll("\\r\\n","\n").replaceAll("\\n","\n").replaceAll("\\r","\n").replace(/\r\n?/g,"\n");}

function resolveEmailVariables(value:string){
  const { year, month, day } = brazilTodayParts();
  const pad=(n:number)=>String(n).padStart(2,"0");
  const hoje=`${year}${pad(month)}${pad(day)}`;
  const hojeFormatado=`${pad(day)}/${pad(month)}/${year}`;
  const yesterday = new Date(Date.UTC(year, month - 1, day - 1));
  const ontem=`${pad(yesterday.getUTCDate())}/${pad(yesterday.getUTCMonth()+1)}/${yesterday.getUTCFullYear()}`;
  return value.replaceAll("\\n", "\n").replaceAll("{HOJE_YYYYMMDD}",hoje).replaceAll("{HOJE_DDMMYYYY}",hojeFormatado).replaceAll("{ONTEM_DDMMYYYY}",ontem);
}
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[CONTROLE DIÁRIO] Falha durante a renderização:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return <main style={{minHeight:"100vh",display:"grid",placeItems:"center",padding:"32px",background:"#f3f7f4",color:"#183b2b",fontFamily:"Arial,sans-serif"}}>
        <section style={{width:"min(680px,100%)",padding:"28px",borderRadius:"16px",background:"#fff",border:"1px solid #d8e5dc",boxShadow:"0 12px 36px rgba(20,60,40,.10)"}}>
          <div style={{fontSize:"12px",fontWeight:700,letterSpacing:"1.5px",color:"#28734b"}}>CONTROLE DIÁRIO · DIAGNÓSTICO</div>
          <h1 style={{fontSize:"24px",margin:"12px 0"}}>O sistema encontrou uma falha ao abrir.</h1>
          <p style={{lineHeight:1.6}}>A aplicação foi protegida para não deixar a tela simplesmente branca. Envie ao suporte a mensagem técnica abaixo:</p>
          <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",padding:"16px",borderRadius:"8px",background:"#f1f4f2",color:"#26352c",fontSize:"13px"}}>{this.state.error.message || String(this.state.error)}</pre>
          <button onClick={() => window.location.reload()} style={{padding:"11px 18px",border:0,borderRadius:"8px",background:"#237347",color:"#fff",fontWeight:700,cursor:"pointer"}}>RECARREGAR SISTEMA</button>
        </section>
      </main>;
    }
    return this.props.children;
  }
}

function App() {
  const [overviewNoticeAccess, setOverviewNoticeAccess] = useState<OverviewNoticeId[]>([]);
  const [expandedSidebarSection, setExpandedSidebarSection] = useState({ expediente: true, acesso: true, gerenciamento: true });
  const [taskViewMode, setTaskViewMode] = useState<"cards" | "list">("cards");
  const [tab, setTab] = useState<"tarefas" | "planilhas" | "importadores" | "atendimentos" | "promocoes" | "inadimplencia" | "manutencoes" | "configuracao" | "sistema" | "administracao" | "supervisao" | "sobre">("tarefas");
  const [firebaseAccess, setFirebaseAccess] = useState<any>({ status: "checking" });
  const isManager = firebaseAccess?.user?.role === "admin" || firebaseAccess?.user?.isSupervisor === true;
  const [firebaseBusy, setFirebaseBusy] = useState(false);
  const [themePreference, setThemePreference] = useState<"corporate-light" | "corporate-dark" | "elegant-light" | "midnight-blue" | "midnight-violet" | "blue-light" | "system">("system");
  const [themeSaving, setThemeSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [successPopup, setSuccessPopup] = useState(false);
  const [incompleteCloseOpen, setIncompleteCloseOpen] = useState(false);
  const [incompleteCloseNote, setIncompleteCloseNote] = useState("");
  const [data, setData] = useState<any>(null);
  const [selectedDate, setSelectedDate] = useState(today());
  const [selectedStartProfile, setSelectedStartProfile] = useState("");
  const [observation, setObservation] = useState("");
  const [emailPanel, setEmailPanel] = useState<any>(null);
  const [taskPanel, setTaskPanel] = useState<any>(null);
  const [roteiroPanel, setRoteiroPanel] = useState<any>(null);
  const [profileSwitch, setProfileSwitch] = useState(false);
  const [myHistoryOpen, setMyHistoryOpen] = useState(false);
  const observationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [promotions, setPromotions] = useState<any[]>([]);
  const [promotionsMessage, setPromotionsMessage] = useState("");
  const [dayPanel, setDayPanel] = useState<string | null>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [historyRecord, setHistoryRecord] = useState<any>(null);
  const [historySource, setHistorySource] = useState<any>(null);
  const [historyMode, setHistoryMode] = useState<"view"|"edit"|null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [sharedNotifications, setSharedNotifications] = useState<SharedNotification[]>([]);
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>({cobranca:true,promocoes:true,manutencoes:true});
  const [dismissedNotificationIds, setDismissedNotificationIds] = useState<string[]>([]);
  const notificationUserId = firebaseAccess?.status === "approved" ? String(firebaseAccess.user?.uid ?? "") : "";
  useEffect(() => {
    if (!notificationUserId) { setTaskViewMode("cards"); return; }
    try {
      const saved = window.localStorage.getItem(`controle-diario:visualizacao-tarefas:${notificationUserId}`);
      setTaskViewMode(saved === "list" ? "list" : "cards");
    } catch { setTaskViewMode("cards"); }
  }, [notificationUserId]);
  function changeTaskViewMode(mode: "cards" | "list") {
    setTaskViewMode(mode);
    if (!notificationUserId) return;
    try { window.localStorage.setItem(`controle-diario:visualizacao-tarefas:${notificationUserId}`, mode); } catch { /* A preferência permanece ativa durante a sessão. */ }
  }
  const visibleNotifications = sharedNotifications.filter(item => notificationPreferences[item.category]);
  const unreadNotificationCount = visibleNotifications.filter(item => !dismissedNotificationIds.includes(item.id)).length;

  function dismissNotification(notificationId: string) {
    if (!notificationUserId) return;
    const next = [...new Set([...dismissedNotificationIds, notificationId])].slice(-500);
    setDismissedNotificationIds(next);
    try { window.localStorage.setItem(`controle-diario:avisos-dispensados:${notificationUserId}`, JSON.stringify(next)); } catch { /* A remoção permanece ativa durante a sessão. */ }
  }

  function clearNotifications() {
    if (!notificationUserId) return;
    const next = [...new Set([...dismissedNotificationIds, ...visibleNotifications.map(item => item.id)])].slice(-500);
    setDismissedNotificationIds(next);
    try { window.localStorage.setItem(`controle-diario:avisos-dispensados:${notificationUserId}`, JSON.stringify(next)); } catch { /* A limpeza permanece ativa durante a sessão. */ }
  }

  async function loadData() { try { const result = await window.controleDiario.firebase.workflow.load(); setData(result); if (result.estado) { setObservation(result.estado.observacao ?? ""); setSelectedDate(result.estado.data); } else { setSelectedDate(today()); } } catch (e) { setData({ erro: e instanceof Error ? e.message : "NÃO FOI POSSÍVEL CARREGAR OS DADOS." }); } }
  useEffect(() => {
    let stop: (() => void) | undefined;
    let active = true;
    try {
      stop = window.controleDiario.firebase.observeAccess(
        (result:any) => {
          if (!active) return;
          setFirebaseAccess((previous:any) => {
            // Login requests are intentionally signed out after being queued or
            // denied. Preserve that outcome instead of replacing it with the
            // observer's follow-up signed-out event.
            if (result.status === "signed-out" &&
                ["pending", "blocked", "rejected", "not-allowed"].includes(previous?.status)) {
              return previous;
            }
            return result;
          });
        },
        (error:Error) => { if (active) setFirebaseAccess({ status:"error", message:error.message }); },
      );
    } catch (error) {
      setFirebaseAccess({ status:"unconfigured", message:error instanceof Error ? error.message : String(error) });
    }
    return () => { active = false; stop?.(); };
  }, []);
  async function signInFirebase() {
    setFirebaseBusy(true);
    setMessage("");
    try {
      const result = await window.controleDiario.firebase.signIn();
      setFirebaseAccess(result);
      if (result.status === "approved") setMessage("LOGIN APROVADO.");
      else if (result.status === "pending") setMessage("SOLICITAÇÃO REGISTRADA OU JÁ PENDENTE. AGUARDE A APROVAÇÃO ADMINISTRATIVA.");
      else if (result.status === "not-allowed") setMessage("DOMÍNIO NÃO AUTORIZADO PARA ACESSO AO CONTROLE DIÁRIO.");
      else if (result.status === "blocked" || result.status === "rejected") setMessage("ACESSO BLOQUEADO OU RECUSADO. CONTATE O ADMINISTRADOR.");
    } catch (error) {
      setFirebaseAccess({ status:"error", message:error instanceof Error ? error.message : String(error) });
      setMessage(error instanceof Error ? error.message : "NÃO FOI POSSÍVEL AUTENTICAR NO FIREBASE.");
    } finally { setFirebaseBusy(false); }
  }
  async function signOutFirebase() {
    setFirebaseBusy(true);
    try { await window.controleDiario.firebase.signOut(); setFirebaseAccess({status:"signed-out"}); }
    catch (error) { setMessage(error instanceof Error ? error.message : "NÃO FOI POSSÍVEL ENCERRAR A SESSÃO FIREBASE."); }
    finally { setFirebaseBusy(false); }
  }
  useEffect(() => { if (firebaseAccess?.status === "approved") { void loadOverviewNoticeAccess().then(setOverviewNoticeAccess).catch(()=>setOverviewNoticeAccess([])); void loadData(); void window.controleDiario.firebase.workflow.carregarPromocoes().then(setPromotions).catch((e:any)=>setPromotionsMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL CARREGAR AS PROMOÇÕES.")); } else { setOverviewNoticeAccess([]); setData(null); setPromotions([]); } }, [firebaseAccess?.status]);
  useEffect(() => {
    if (!notificationUserId) { setDismissedNotificationIds([]); return; }
    try {
      const stored = JSON.parse(window.localStorage.getItem(`controle-diario:avisos-dispensados:${notificationUserId}`) ?? "[]");
      const previouslySeen = JSON.parse(window.localStorage.getItem(`controle-diario:avisos-lidos:${notificationUserId}`) ?? "[]");
      const dismissed = [...new Set([
        ...(Array.isArray(stored) ? stored : []),
        ...(Array.isArray(previouslySeen) ? previouslySeen : []),
      ].filter((id): id is string => typeof id === "string"))].slice(-500);
      setDismissedNotificationIds(dismissed);
      window.localStorage.setItem(`controle-diario:avisos-dispensados:${notificationUserId}`, JSON.stringify(dismissed));
    } catch { setDismissedNotificationIds([]); }
  }, [notificationUserId]);

  useEffect(() => {
    if (firebaseAccess?.status !== "approved") {
      setSharedNotifications([]);
      setNotificationPreferences({cobranca:true,promocoes:true,manutencoes:true});
      return;
    }
    let active = true;
    let stop: (() => void) | undefined;
    void loadNotificationPreferences().then(value => { if (active) setNotificationPreferences(value); }).catch(error => setMessage(error instanceof Error ? error.message : "NÃO FOI POSSÍVEL CARREGAR OS AVISOS."));
    stop = subscribeSharedNotifications(items => { if (active) setSharedNotifications(items); }, error => { if (active) setMessage(error.message); });
    return () => { active = false; stop?.(); };
  }, [firebaseAccess?.status]);

  const previousFirebaseStatus = useRef(firebaseAccess?.status);
  useEffect(() => {
    const previousStatus = previousFirebaseStatus.current;
    previousFirebaseStatus.current = firebaseAccess?.status;
    // A página pública "Sobre o site" não deve ser sobrescrita pelas
    // transições assíncronas de autenticação.
    if (tab === "sobre") return;
    if (firebaseAccess?.status === "approved") {
      // On refresh/login, land on the main work screen instead of Sistema.
      if (previousStatus !== "approved") setTab("tarefas");
      else if (tab === "administracao" && firebaseAccess?.user?.role !== "admin") setTab("sistema");
    } else if (firebaseAccess?.status && firebaseAccess.status !== "checking") {
      setTab("sistema");
    }
  }, [firebaseAccess?.status, firebaseAccess?.user?.role, tab]);
  useEffect(() => {
    let active = true;
    if (firebaseAccess?.status === "approved") {
      void window.controleDiario.firebase.loadThemePreference()
        .then((theme) => { if (active) setThemePreference(theme); })
        .catch(() => { if (active) setThemePreference("system"); });
    } else {
      setThemePreference("system");
    }
    return () => { active = false; };
  }, [firebaseAccess?.status]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolvedTheme = themePreference === "system"
        ? (media.matches ? "corporate-dark" : "corporate-light")
        : themePreference;
      const dark = resolvedTheme === "corporate-dark" || resolvedTheme === "midnight-blue" || resolvedTheme === "midnight-violet";
      document.documentElement.dataset.theme = resolvedTheme;
      document.documentElement.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    if (themePreference !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [themePreference]);
  async function changeThemePreference(theme: "corporate-light" | "corporate-dark" | "elegant-light" | "midnight-blue" | "midnight-violet" | "blue-light" | "system") {
    const previous = themePreference;
    setThemePreference(theme);
    if (firebaseAccess?.status !== "approved") return;
    setThemeSaving(true);
    try {
      await window.controleDiario.firebase.saveThemePreference(theme);
    } catch (error) {
      setThemePreference(previous);
      setMessage(error instanceof Error ? error.message : "NÃO FOI POSSÍVEL SALVAR A APARÊNCIA.");
    } finally {
      setThemeSaving(false);
    }
  }

  useEffect(() => () => { if (observationTimer.current) clearTimeout(observationTimer.current); }, []);

  const config = data?.configuracao, state = data?.estado;
  // Aviso nativo do navegador quando há expediente aberto e a pessoa tenta sair/fechar a aba.
  useEffect(() => {
    if (firebaseAccess?.status !== "approved" || !state) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [firebaseAccess?.status, state?.id, state?.data]);
  const allowedProfileIds: string[] = firebaseAccess?.status === "approved" ? (firebaseAccess.user.allowedProfileIds ?? []) : [];
  const profiles = useMemo(() => { if (!config) return []; const frozen=state?.catalogSnapshot; const sourceProfiles=frozen?.perfis?.perfis ?? config.perfis.perfis; const order=frozen?.layout?.ordemPerfis ?? config.layout?.ordemPerfis ?? []; const allowed=new Set(allowedProfileIds); return order.map((id:string)=>sourceProfiles.find((p:any)=>p.id===id)).filter((p:any)=>p?.ativo && allowed.has(p.id)); }, [config,state,firebaseAccess]);
  const geralHasTasks = Boolean(config && profiles.some((profile: any) => { return (profile.tarefas ?? []).some((taskId: string) => config.tarefas.tarefas.some((task: any) => task.id === taskId && task.ativo)); }));
  useEffect(() => {
    if (!profiles.length || selectedStartProfile) return;
    let active = true;
    void window.controleDiario.firebase.workflow.perfilAnterior()
      .then((previousId:string | null) => {
        if (!active) return;
        const available = previousId === "GERAL" ? geralHasTasks : profiles.some((profile:any) => profile.id === previousId);
        setSelectedStartProfile(available ? previousId! : profiles[0].id);
      })
      .catch(() => { if (active) setSelectedStartProfile(profiles[0].id); });
    return () => { active = false; };
  }, [profiles, selectedStartProfile, geralHasTasks]);
  const allowedMenuTabs = new Set<string>(["sistema", "sobre", "planilhas", "importadores", "atendimentos", ...(config?.layout?.abas ?? ["tarefas","manutencoes","promocoes","meta","inadimplencia","supervisao","configuracao"])]);
  const showMenu = (id:string) => (id === "administracao" || id === "supervisao" || allowedMenuTabs.has(id)) && (id !== "administracao" || firebaseAccess?.user?.role === "admin") && (id !== "planilhas" || firebaseAccess?.status === "approved") && (id !== "importadores" || firebaseAccess?.status === "approved") && (id !== "promocoes" || firebaseAccess?.status === "approved") && (id !== "supervisao" || isManager || overviewNoticeAccess.length > 0);
  useEffect(() => { if (firebaseAccess?.status === "approved" && tab !== "sistema" && !showMenu(tab)) setTab("sistema"); }, [firebaseAccess?.status, firebaseAccess?.user?.role, config?.layout?.abas?.join("|"), tab, overviewNoticeAccess.join("|")]);
  const expansionMode = config?.layout?.criacaoRoteiro?.modo ?? "POPUP";
  const expansionPosition = config?.layout?.expansaoLateral?.posicao ?? "direita";
  const taskGridColumns = config?.layout?.tarefasColunas === 2 ? 2 : 3;
  const activeSpreadsheetProfileId = state?.perfil?.id ?? selectedStartProfile;
  function progress(s:any) { if (!s) return {done:0,total:0,percentage:0}; const ids=new Set<string>(); for(const e of s.emailsGlobais??[])ids.add(e.id); for(const t of s.tarefas??[])for(const e of t.emailsVinculados??[])ids.add(e.id); let done=(s.tarefas??[]).filter((t:any)=>t.concluida).length; for(const id of ids){const e=(s.emailsGlobais??[]).find((x:any)=>x.id===id)??(s.tarefas??[]).flatMap((t:any)=>t.emailsVinculados??[]).find((x:any)=>x.id===id);if(e?.concluido)done++;} const total=(s.tarefas??[]).length+ids.size; return {done,total,percentage:total?Math.round(done/total*100):0}; }
  const prog = progress(state);
  async function start(profileId:string){setBusy(true);setMessage("");try{await window.controleDiario.firebase.workflow.iniciar({data:selectedDate,perfilId:profileId});await loadData();}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL INICIAR O EXPEDIENTE.");}finally{setBusy(false);}}
  async function mark(tipo:"tarefa"|"email",id:string,concluido:boolean){setBusy(true);try{const r=await window.controleDiario.firebase.workflow.marcar({tipo,id,concluido});setData((o:any)=>o?({...o,estado:r.state}):o);}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR A MARCAÇÃO.");}finally{setBusy(false);}}
  function changeObservation(value:string){setObservation(value);if(observationTimer.current)clearTimeout(observationTimer.current);observationTimer.current=setTimeout(async()=>{try{const r=await window.controleDiario.firebase.workflow.observacao(value);setData((o:any)=>o?({...o,estado:r}):o);}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR A OBSERVAÇÃO.");}},600);}
  async function saveAttendance(record:any){ if(!state) throw new Error("INICIE UM EXPEDIENTE ANTES DE REGISTRAR TICKETS."); setBusy(true); try { const saved=await window.controleDiario.firebase.workflow.salvarAtendimento(record); setData((current:any)=>current?({...current,estado:saved}):current); } catch(e) { setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR O TICKET NO EXPEDIENTE."); throw e; } finally { setBusy(false); } }
  async function replaceAttendances(records:any[]){ if(!state) throw new Error("INICIE UM EXPEDIENTE ANTES DE ALTERAR OS TICKETS."); setBusy(true); try { const saved=await window.controleDiario.firebase.workflow.substituirAtendimentos(records); setData((current:any)=>current?({...current,estado:saved}):current); } catch(e) { setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL ATUALIZAR OS ATENDIMENTOS."); throw e; } finally { setBusy(false); } }
  async function conclude(){if(prog.total>0 && prog.percentage<100){setIncompleteCloseNote("");setIncompleteCloseOpen(true);return;}setBusy(true);setMessage("");try{await window.controleDiario.firebase.workflow.concluir();await loadData();setSuccessPopup(true);}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL CONCLUIR O EXPEDIENTE.");}finally{setBusy(false);}}
  async function confirmIncompleteClose(){setBusy(true);setMessage("");try{const note=incompleteCloseNote.trim();if(note){const existing=observation.trim();const added="ENCERRAMENTO INCOMPLETO: "+note;const merged=existing?existing+"\n\n"+added:added;await window.controleDiario.firebase.workflow.observacao(merged);setObservation(merged);}await window.controleDiario.firebase.workflow.concluir();setIncompleteCloseOpen(false);await loadData();setSuccessPopup(true);}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL CONCLUIR O EXPEDIENTE.");}finally{setBusy(false);}}
  async function switchProfile(profileId:string){
    if (!state || profileId===state.perfil.id) { setProfileSwitch(false); return; }
    const pName = profileId === "GERAL" ? "GERAL" : profiles.find((p:any)=>p.id===profileId)?.nome ?? profileId;
    if (!window.confirm(`TROCAR PARA O PERFIL ${pName}? As marcações das tarefas/e-mails que também existirem no novo perfil serão preservadas.`)) return;
    setBusy(true); setMessage("");
    try { await window.controleDiario.firebase.workflow.trocarPerfil(profileId); await loadData(); setProfileSwitch(false); }
    catch(e){ setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL TROCAR O PERFIL."); }
    finally { setBusy(false); }
  }

  async function saveTaskCreation(task:any, value:string){
    if(!config) return; const next=JSON.parse(JSON.stringify(config)); const t=next.tarefas.tarefas.find((x:any)=>x.id===task.id); if(!t)return; t.criacao=value; setBusy(true); try { const saved=await window.controleDiario.firebase.workflow.salvarTarefa({id:task.id,criacao:value}); setData(saved); setTaskPanel(null); } catch(e){ setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR A CRIAÇÃO."); } finally { setBusy(false); }
  }

  async function saveTaskRoteiro(task:any, value:string){
    if(!config) return; setBusy(true); try { const saved=await window.controleDiario.firebase.workflow.salvarTarefa({id:task.id,roteiro:value}); setData(saved); setRoteiroPanel(null); } catch(e){ setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR O ROTEIRO."); } finally { setBusy(false); }
  }

  async function resetTaskText(task:any, field:"criacao"|"roteiro", closeEditor:()=>void){
    setBusy(true);
    try {
      const saved=await window.controleDiario.firebase.workflow.redefinirConteudoTarefa({id:task.id,field});
      setData(saved);
      closeEditor();
      setMessage(field==="criacao"?"CRIAÇÃO REDEFINIDA PARA O PADRÃO INSTITUCIONAL.":"ROTEIRO REDEFINIDO PARA O PADRÃO INSTITUCIONAL.");
    } catch(e) {
      setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL REDEFINIR O CONTEÚDO.");
    } finally { setBusy(false); }
  }

  async function abandon(){if(!window.confirm(`ABANDONAR EXPEDIENTE? O registro em produção de ${brDate(state.data)} será descartado. Nenhum histórico será criado.`))return;setBusy(true);try{await window.controleDiario.firebase.workflow.abandonar();await loadData();setObservation("");}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL ABANDONAR O EXPEDIENTE.");}finally{setBusy(false);}}
  async function savePromotions(items:any[]){ const saved=await window.controleDiario.firebase.workflow.salvarPromocoes(items); setPromotions(saved); }
  async function saveConfig(nextConfig:any){ setBusy(true); setMessage(""); try { const result=await window.controleDiario.firebase.workflow.salvarConfiguracao(nextConfig); setData(result); setMessage("CONFIGURAÇÃO SALVA."); } catch(e){ setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR A CONFIGURAÇÃO."); throw e; } finally { setBusy(false); } }
  async function savePersonalLayout(layout:any){ setBusy(true); setMessage(""); try { const result=await window.controleDiario.firebase.workflow.salvarLayout(layout); setData(result); setMessage("LAYOUT PESSOAL SALVO E CONFIRMADO."); } catch(e){ setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR O LAYOUT PESSOAL."); throw e; } finally { setBusy(false); } }


  async function openDay(date:string){
    setDayPanel(date); setHistoryRecord(null); setHistoryMode(null);
    const vs = await window.controleDiario.firebase.workflow.versoes(date); setVersions(vs);
  }
  async function openVersion(v:number){ const rec=await window.controleDiario.firebase.workflow.ler({date:dayPanel!,versao:v});setHistoryRecord(rec);setHistorySource(rec);setHistoryMode("view"); }
  function editHistoryTask(taskId:string,checked:boolean){setHistoryRecord((r:any)=>({...r,tarefas:r.tarefas.map((t:any)=>t.id===taskId?{...t,concluida:checked,emailsVinculados:t.emailsVinculados.map((e:any)=>({...e,concluido:checked}))}:t),emailsGlobais:r.emailsGlobais.map((e:any)=>{const t=r.tarefas.find((x:any)=>x.id===taskId);return t?.emailsVinculados?.some((x:any)=>x.id===e.id)?{...e,concluido:checked}:e})}));}
  function editHistoryEmail(emailId:string,checked:boolean){setHistoryRecord((r:any)=>({...r,emailsGlobais:r.emailsGlobais.map((e:any)=>e.id===emailId?{...e,concluido:checked}:e),tarefas:r.tarefas.map((t:any)=>({...t,emailsVinculados:t.emailsVinculados.map((e:any)=>e.id===emailId?{...e,concluido:checked}:e)}))}));}
  async function saveErrata(){if(!historySource||!historyRecord)return;setBusy(true);try{const saved=await window.controleDiario.firebase.workflow.errata({source:historySource,edited:{tarefas:historyRecord.tarefas,emailsGlobais:historyRecord.emailsGlobais,observacao:historyRecord.observacao}});setHistoryRecord(saved);setHistorySource(saved);setHistoryMode("view");setVersions(await window.controleDiario.firebase.workflow.versoes(dayPanel!));}catch(e){setMessage(e instanceof Error?e.message:"NÃO FOI POSSÍVEL SALVAR A ERRATA.");}finally{setBusy(false);}}

  return <div className="app app-shell">
    <img className="company-watermark" src="./leste-logo.svg" alt="" aria-hidden="true" />
    <aside className="app-sidebar">
      <a className="sidebar-brand sidebar-home-link" href="./" aria-label="CONTROLE DIÁRIO — voltar à página inicial"><span className="sidebar-monogram">CD</span><div><strong>CONTROLE</strong><span>DIÁRIO</span></div></a>
      <div className="sidebar-company-top"><img src="./leste-logo.svg" alt="Leste Telecom" /></div>
      {firebaseAccess?.status === "approved" && <>
        <button className="sidebar-section-toggle" aria-expanded={expandedSidebarSection.expediente} onClick={()=>setExpandedSidebarSection(current=>({...current, expediente:!current.expediente}))}><span>EXPEDIENTE</span><span className="sidebar-section-toggle-icon">{expandedSidebarSection.expediente?"−":"+"}</span></button>
        {expandedSidebarSection.expediente&&<>
          {showMenu("supervisao")&&<button className={`sidebar-item ${tab==="supervisao"?"active":""}`} onClick={()=>setTab("supervisao")}><span className="sidebar-icon">◉</span><span>Visão Geral</span></button>}
          {showMenu("tarefas")&&<button className={`sidebar-item ${tab==="tarefas"?"active":""}`} onClick={()=>setTab("tarefas")}><span className="sidebar-icon">✓</span><span>Expediente</span></button>}
          {showMenu("planilhas")&&<button className={`sidebar-item ${tab==="planilhas"?"active":""}`} onClick={()=>setTab("planilhas")}><span className="sidebar-icon">▦</span><span>Arquivos</span></button>}
          {showMenu("importadores")&&<button className={`sidebar-item ${tab==="importadores"?"active":""}`} onClick={()=>setTab("importadores")}><span className="sidebar-icon">⇧</span><span>Importadores</span></button>}
          {showMenu("atendimentos")&&<button className={`sidebar-item ${tab==="atendimentos"?"active":""}`} onClick={()=>setTab("atendimentos")}><span className="sidebar-icon">▤</span><span>Atendimentos</span></button>}
        </>}
        <button className="sidebar-section-toggle" aria-expanded={expandedSidebarSection.acesso} onClick={()=>setExpandedSidebarSection(current=>({...current, acesso:!current.acesso}))}><span>COMUNICAÇÃO</span><span className="sidebar-section-toggle-icon">{expandedSidebarSection.acesso?"−":"+"}</span></button>
        {expandedSidebarSection.acesso&&<>
          {showMenu("inadimplencia")&&<button className={`sidebar-item ${tab==="inadimplencia"?"active":""}`} onClick={()=>setTab("inadimplencia")}><span className="sidebar-icon">⚠</span><span>Inadimplência</span></button>}
          {showMenu("manutencoes")&&<button className={`sidebar-item ${tab==="manutencoes"?"active":""}`} onClick={()=>setTab("manutencoes")}><span className="sidebar-icon">⚒</span><span>Área Falha</span></button>}
          {showMenu("promocoes")&&<button className={`sidebar-item ${tab==="promocoes"?"active":""}`} onClick={()=>setTab("promocoes")}><span className="sidebar-icon">％</span><span>Promoções</span></button>}
        </>}
      </>}
      <button className="sidebar-section-toggle" aria-expanded={expandedSidebarSection.gerenciamento} onClick={()=>setExpandedSidebarSection(current=>({...current, gerenciamento:!current.gerenciamento}))}><span>GERENCIAMENTO</span><span className="sidebar-section-toggle-icon">{expandedSidebarSection.gerenciamento?"−":"+"}</span></button>
      {expandedSidebarSection.gerenciamento&&<>
        {firebaseAccess?.status === "approved" && <>
          {showMenu("configuracao")&&<button className={`sidebar-item ${tab==="configuracao"?"active":""}`} onClick={()=>setTab("configuracao")}><span className="sidebar-icon">⚙</span><span>Configuração</span></button>}
          {firebaseAccess?.user?.role==="admin"&&<button className={`sidebar-item ${tab==="administracao"?"active":""}`} onClick={()=>setTab("administracao")}><span className="sidebar-icon">▣</span><span>Administração</span></button>}
        </>}
        <button className={`sidebar-item ${tab==="sobre"?"active":""}`} onClick={()=>setTab("sobre")}><span className="sidebar-icon">ⓘ</span><span>Sobre o site</span></button>
        <button className={`sidebar-item ${tab==="sistema"?"active":""}`} onClick={()=>setTab("sistema")}><span className="sidebar-icon">◈</span><span>Sistema</span></button>
      </>}
      <div className="sidebar-footer"><span className={firebaseAccess?.status==="approved"?"connection-dot connected":"connection-dot"}></span><span>{firebaseAccess?.status==="approved"?"Conectado":"Não conectado"}</span></div>
    </aside>
    <div className="app-main">
    <header className="header"><div className="header-page-title"><div className="page-eyebrow">CONTROLE DIÁRIO</div><strong>{({tarefas:"Expediente",planilhas:"Arquivos",importadores:"Importadores",atendimentos:"Atendimentos",promocoes:"Promoções",inadimplencia:"Inadimplência",manutencoes:"Área Falha",configuracao:"Configuração",sistema:"Sistema",administracao:"Administração",supervisao:"Visão Geral",sobre:"Sobre o site"})[tab]}</strong></div><div className="header-center-tools"><nav className="quick-links" aria-label="Atalhos corporativos">{([{id:"sosbeta",label:"SOS Beta",url:"https://sosbeta.lestetelecom.com.br/"},{id:"email",label:"Email",url:"https://mail.google.com/mail/u/0/#inbox"},{id:"chat",label:"Chat",url:"https://chat.google.com/app/chat/"},{id:"keep",label:"Keep",url:"https://keep.google.com/#home"},{id:"wiki",label:"Wiki",url:"https://wikileste.lestetelecom.com.br/home"},{id:"calendario",label:"Calendário",url:"https://calendar.google.com/calendar/u/0/r"},{id:"flit",label:"Flit",url:"https://web2.flitapp.com.br/"},{id:"youk",label:"Youk",url:"https://web.youk.com.br/"}] as const).filter(item=>firebaseAccess?.status!=="approved" || config?.layout?.atalhosCabecalho?.[item.id]!==false).map(item=><a key={item.id} href={item.url} target="_blank" rel="noopener noreferrer" aria-label={item.label} title={item.label}>{item.label}</a>)}{firebaseAccess?.status==="approved"&&(config?.layout?.atalhosPersonalizados??[]).filter((item:any)=>item.ativo!==false&&(item.url.startsWith("https://")||item.url.startsWith("http://"))).map((item:any)=><a key={item.id} href={item.url} target="_blank" rel="noopener noreferrer" aria-label={item.nome} title={item.nome}>{item.nome}</a>)}</nav></div><div className="header-status">{busy?"Salvando alterações…":"Organização do expediente"}</div><div className="header-notifications"><button type="button" className={`notification-bell${unreadNotificationCount>0?" has-unread":""}`} aria-label={unreadNotificationCount>0?`Abrir central de alertas: ${unreadNotificationCount} aviso(s) não lido(s)`:"Abrir central de alertas"} aria-expanded={notificationsOpen} onClick={()=>setNotificationsOpen(open=>!open)} title={unreadNotificationCount>0?`${unreadNotificationCount} aviso(s) não lido(s)`:"Central de alertas"}><span aria-hidden="true">🔔</span>{unreadNotificationCount>0&&<span className="notification-unread-count" aria-hidden="true">{unreadNotificationCount>99?"99+":unreadNotificationCount}</span>}</button>{notificationsOpen&&<div className="notification-popover" role="dialog" aria-label="Central de alertas"><strong>CENTRAL DE ALERTAS</strong>{visibleNotifications.filter(item=>!dismissedNotificationIds.includes(item.id)).length===0?<p>NÃO HÁ NOTIFICAÇÕES PENDENTES.</p>:<ul>{visibleNotifications.filter(item=>!dismissedNotificationIds.includes(item.id)).map(item=><li key={item.id}><button type="button" className="notification-entry" onClick={()=>{dismissNotification(item.id);setNotificationsOpen(false);setTab(item.target as any);}}>{item.message}</button></li>)}</ul>}{visibleNotifications.some(item=>!dismissedNotificationIds.includes(item.id))&&<button type="button" className="notification-clear-button" onClick={clearNotifications}>LIMPAR NOTIFICAÇÕES</button>}</div>}</div></header>
    <main className="content">
      {tab==="sobre" ? <section className="card about-site-card"> <div className="workspace-intro"> <h2>Controle Diário</h2> <p>Uma plataforma de organização e acompanhamento das atividades operacionais.</p> </div> <h3>Nossa finalidade</h3> <p>O Controle Diário nasceu como uma ferramenta para ajudar um atendente/backoffice a executar as tarefas do seu expediente.</p> <p>Diferente dos sistemas da empresa, este site não nasceu de um setor administrativo. O Controle Diário é uma ideia nascida no atendimento ao cliente via chat, criado por um atendente e auxiliado por seus colegas de trabalho.</p> <p>Por conta disso ele não tem acesso nem integração alguma com nenhum site, sistema ou planilha da empresa.</p> <p>Seu foco sempre foi facilitar a vida dos atendentes e analistas sem precisar ter privilégios de administrador em nenhum processo interno.</p> <p>Porém o projeto cresceu, ganhou novas áreas e funções. E muitas delas necessitam de acesso privilegiado aos códigos. Por isso a limitação de diversas funções. Isso não é um problema mas sim uma promessa.</p> <p>O Controle Diário é uma proposta de que é possível otimizar situações do cotidiano e ajudar na boa conclusão do expediente.</p> </section>  : tab==="planilhas" && firebaseAccess?.status==="approved" ? <PlanilhasPanel perfilId={activeSpreadsheetProfileId} perfis={config?.perfis?.perfis??[]} canManage={false} mode="access"/>
      : tab==="configuracao" ? (data?.configuracao ? <ConfigurationPanel initial={data.configuracao} onSave={saveConfig} onSaveLayout={savePersonalLayout} onClose={()=>setTab("tarefas")} busy={busy} embedded canManageCatalog={firebaseAccess?.user?.role==="admin" || firebaseAccess?.user?.isSupervisor===true} canAdmin={firebaseAccess?.user?.role==="admin"} themePreference={themePreference} onThemeChange={changeThemePreference} themeSaving={themeSaving} promotions={promotions} onSavePromotions={savePromotions} canManageSpreadsheets={isManager} canManageImporters={isManager} spreadsheetProfileId={activeSpreadsheetProfileId} spreadsheetProfiles={config?.perfis?.perfis??[]}/> : <section className="card"><div className="profile">CARREGANDO CONFIGURAÇÃO…</div></section>)
      : tab==="importadores" && firebaseAccess?.status==="approved" ? <ImportadoresPanel perfilId={activeSpreadsheetProfileId} perfis={config?.perfis?.perfis??[]} canManage={false} mode="access"/>
       : tab==="atendimentos" && firebaseAccess?.status==="approved" ? <AtendimentosPanel onSave={saveAttendance} hasExpediente={Boolean(state)} />
      : tab==="promocoes" && firebaseAccess?.status==="approved" ? <PromotionPanel promotions={promotions} message={promotionsMessage} canManage={firebaseAccess?.user?.role==="admin" || firebaseAccess?.user?.isSupervisor===true} onSave={savePromotions}/> 
      : tab==="manutencoes" && firebaseAccess?.status==="approved" ? <MaintenancePanel />
      : tab==="inadimplencia" && firebaseAccess?.status==="approved" ? <DelinquencyPanel />
      : tab==="supervisao" && firebaseAccess?.status==="approved" && (isManager || overviewNoticeAccess.length > 0) ? (isManager ? <SupervisaoPanel /> : <AvisosPanel allowed={overviewNoticeAccess} />)
      : tab==="administracao" && firebaseAccess?.status==="approved" && firebaseAccess?.user?.role==="admin" ? <FirebaseAdminPanel />
      : tab==="sistema" ? <section className="system-workspace"><div className="workspace-intro"><h2>Conta e acesso</h2><p>Gerencie sua sessão.</p></div><div className="system-workspace-grid"><div className="system-workspace-card"><span className="system-workspace-label">IDENTIDADE</span><strong>{firebaseAccess.status==="approved" ? (firebaseAccess.user?.email || "ACESSO APROVADO") : firebaseAccess.status==="pending" ? "AGUARDANDO APROVAÇÃO" : firebaseAccess.status==="blocked" || firebaseAccess.status==="rejected" ? "ACESSO BLOQUEADO/RECUSADO" : firebaseAccess.status==="not-allowed" ? "DOMÍNIO NÃO AUTORIZADO" : firebaseAccess.status==="signed-out" ? "NÃO CONECTADO" : firebaseAccess.status==="unconfigured" ? "FIREBASE NÃO CONFIGURADO" : firebaseAccess.status==="error" ? "ERRO NA AUTENTICAÇÃO" : "VERIFICANDO SESSÃO…"}</strong><p>{firebaseAccess.status==="approved" ? "Conta autenticada e perfil aprovado." : firebaseAccess.status==="pending" ? "Sua solicitação precisa ser aprovada por um administrador." : firebaseAccess.status==="unconfigured" ? (firebaseAccess.message || "Configure as variáveis VITE_FIREBASE_* no ambiente de compilação.") : firebaseAccess.status==="error" ? (firebaseAccess.message || "Não foi possível verificar o acesso.") : "É necessário se identificar."}</p>{firebaseAccess.status==="approved" ? <button disabled={firebaseBusy} onClick={()=>void signOutFirebase()}>SAIR</button> : <button disabled={firebaseBusy || firebaseAccess.status==="checking"} onClick={()=>void signInFirebase()}>{firebaseBusy?"AGUARDE…":"ENTRAR"}</button>}</div></div>{firebaseAccess.status==="approved" && firebaseAccess.user?.role==="admin" && <div className="system-workspace-grid system-admin-entry"><div className="system-workspace-card"><span className="system-workspace-label">ÁREA RESTRITA</span><strong>Administração</strong><p>Gerencie colaboradores, solicitações de acesso e recursos administrativos do Controle Diário.</p><button className="primary" type="button" onClick={()=>setTab("administracao")}>ACESSAR ADMINISTRAÇÃO</button></div></div>}{message&&<p className="system-message">{message}</p>}</section>

      :<>
        {firebaseAccess?.status!=="approved"?<section className="card"><div className="profile">FAÇA LOGIN PARA INICIAR.</div><p>Abra <strong>SISTEMA</strong> e entre com sua conta.</p></section>:data?.erro?<section className="card"><div className="system-message">{data.erro}</div></section>:state?<section className="work-card"><div className="work-top"><div><div className="date">{brDate(state.data)}</div><div className="profile">{state.perfil.nome}</div></div><div className="work-actions"><button className="profile-switch" disabled={busy} onClick={()=>setProfileSwitch(true)}>TROCAR PERFIL</button><button className="profile-switch" disabled={busy} onClick={()=>setMyHistoryOpen(true)}>MEU HISTÓRICO</button><button className="abandon" disabled={busy} onClick={()=>void abandon()}>✕</button></div></div><div className={`obligations task-obligations-grid ${taskViewMode === "list" ? "task-view-list" : "task-view-cards"}`} style={{"--task-grid-columns":taskGridColumns} as React.CSSProperties}><div className="task-view-heading"><h2 className="obligations-title">Tarefas</h2><div className="task-view-switch" role="group" aria-label="Formato de visualização das tarefas"><button type="button" className={taskViewMode === "cards" ? "active" : ""} title="Visualizar em cartões" aria-label="Visualizar em cartões" aria-pressed={taskViewMode === "cards"} onClick={()=>changeTaskViewMode("cards")}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg></button><button type="button" className={taskViewMode === "list" ? "active" : ""} title="Visualizar em lista" aria-label="Visualizar em lista" aria-pressed={taskViewMode === "list"} onClick={()=>changeTaskViewMode("list")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h12M9 12h12M9 19h12"/><circle cx="4" cy="5" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="19" r="1"/></svg></button></div></div>{state.tarefas.length===0 && state.emailsGlobais.length===0 ? <p className="empty-obligations">Este perfil não possui tarefas ou e-mails vinculados. Você pode encerrar o expediente normalmente.</p> : null}{state.tarefas.map((task:any)=><div className={`task-row task-card ${task.concluida?"is-complete":""}`} key={task.id} role="checkbox" aria-checked={Boolean(task.concluida)} aria-label={task.nome} aria-disabled={busy} tabIndex={busy?-1:0} onClick={()=>{if(!busy)void mark("tarefa",task.id,!task.concluida)}} onKeyDown={e=>{if(!busy&&(e.key==="Enter"||e.key===" ")){e.preventDefault();void mark("tarefa",task.id,!task.concluida)}}}><div className="task-card-heading">{taskViewMode === "list" && <input className="task-list-completion" type="checkbox" checked={Boolean(task.concluida)} disabled={busy} aria-label={`Marcar ${task.nome} como concluída`} onClick={e=>e.stopPropagation()} onChange={e=>void mark("tarefa",task.id,e.target.checked)}/>}{task.link?<button className={`task-name-link ${task.concluida?"done":""}`} onMouseDown={e=>e.preventDefault()} onClick={e=>{e.preventDefault();e.stopPropagation();window.open(task.link,"_blank")}}>{task.nome}</button>:<span className={task.concluida?"done":""}>{task.nome}</span>}</div><span className="task-tools"><button onClick={e=>{e.stopPropagation();setTaskPanel(task)}}>CRIAÇÃO</button><button onClick={e=>{e.stopPropagation();setRoteiroPanel(task)}}>ROTEIRO</button><TaskImporterButton taskId={task.id} perfilId={state.perfil.id}/></span>{task.emailsVinculados?.map((email:any)=><label className="email-row" key={`${task.id}-${email.id}`} onClick={e=>e.stopPropagation()}><input type="checkbox" checked={Boolean(email.concluido)} disabled={busy} onChange={e=>void mark("email",email.id,e.target.checked)}/>{email.titulo || email.corpo ? <button className="email-name" onClick={e=>{e.stopPropagation();setEmailPanel(email)}}>{email.nome}</button> : <span className="email-name">{email.nome}</span>}</label>)}{task.concluida&&<span className="task-card-check" aria-hidden="true">✓</span>}</div>)}{config?.layout?.mostrarEmailsGlobais!==false&&state.emailsGlobais?.map((email:any)=><label className="email-row global-email" key={`global-${email.id}`}><input type="checkbox" checked={Boolean(email.concluido)} disabled={busy} onChange={e=>void mark("email",email.id,e.target.checked)}/><button className="email-name" onClick={()=>setEmailPanel(email)}>{email.nome}</button></label>)}</div>{(state.atendimentos ?? []).length > 0 && <AttendanceRowsList rows={state.atendimentos ?? []} editable onChange={replaceAttendances}/>}<label className="observation"><span>OBSERVAÇÃO</span><textarea value={observation} onChange={e=>changeObservation(e.target.value)} placeholder="Opcional"/></label>{<button className="conclude" disabled={busy} onClick={()=>void conclude()}>✓ ENCERRAR EXPEDIENTE</button>}<div className="progress-head"><span>PROGRESSO</span><strong>{prog.done}/{prog.total} — {prog.percentage}%</strong></div><div className="progress"><div style={{width:`${prog.percentage}%`}}/></div>{message&&<p className="system-message">{message}</p>}</section>:<section className="card start-card"><div className="history-start-row"><label className="date-select"><span>DATA</span><input type="date" value={selectedDate} onChange={e=>setSelectedDate(e.target.value)}/></label><button className="profile-switch history-start-button" type="button" disabled={busy} onClick={()=>setMyHistoryOpen(true)}>MEU HISTÓRICO</button></div><label className="start-profile-select"><span>PERFIL</span><select value={selectedStartProfile} disabled={busy || (!profiles.length && !geralHasTasks)} onChange={e=>setSelectedStartProfile(e.target.value)}><option value="" disabled>SELECIONE O PERFIL</option>{profiles.map((p:any)=><option key={p.id} value={p.id}>{p.nome}</option>)}{geralHasTasks&&<option value="GERAL">GERAL</option>}</select></label><button className="start-expediente-button" disabled={busy || !selectedDate || !selectedStartProfile} onClick={()=>void start(selectedStartProfile)}>{busy?"INICIANDO…":"INICIAR EXPEDIENTE"}</button>{message&&<p className="system-message">{message}</p>}</section>}
      </>}
    </main>
    </div>
    {incompleteCloseOpen&&<div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="incomplete-close-title"><section className="day-modal incomplete-close-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2 id="incomplete-close-title">Vamos encerrar seu expediente?</h2><button disabled={busy} onClick={()=>setIncompleteCloseOpen(false)}>✕</button></div><div className="incomplete-close-message"><p>Seu expediente está <strong>{prog.percentage}% concluído</strong>. Tudo bem encerrar mesmo assim.</p><p>As tarefas que ficaram pendentes continuarão marcadas como não concluídas e serão preservadas no histórico.</p></div><label className="incomplete-close-observation"><span>OBSERVAÇÃO (OPCIONAL)</span><textarea value={incompleteCloseNote} disabled={busy} onChange={e=>setIncompleteCloseNote(e.target.value)} placeholder="Se quiser, conte brevemente o motivo ou deixe alguma informação para o histórico." rows={4}/></label><div className="modal-actions"><button disabled={busy} onClick={()=>setIncompleteCloseOpen(false)}>VOLTAR ÀS TAREFAS</button><button className="conclude" disabled={busy} onClick={()=>void confirmIncompleteClose()}>{busy?"ENCERRANDO…":"ENCERRAR EXPEDIENTE"}</button></div></section></div>}{successPopup&&<div className="modal-backdrop success-backdrop" role="dialog" aria-modal="true" aria-labelledby="success-title"><section className="success-popup"><img src="./leste-logo.svg" alt="Leste Telecom" className="success-logo"/><div className="success-check" aria-hidden="true">✓</div><h2 id="success-title">Parabéns!</h2><p>Tarefas do dia encerradas.</p><span>Expediente concluído e histórico salvo com sucesso.</span><button className="success-continue" onClick={()=>setSuccessPopup(false)}>CONTINUAR</button></section></div>}
    {emailPanel&&<aside className="side-panel"><button className="close-panel" onClick={()=>setEmailPanel(null)}>✕</button><h2>{emailPanel.nome}</h2><h3>TÍTULO</h3><pre>{resolveEmailVariables(emailPanel.titulo)}</pre><h3>TEXTO</h3><pre>{resolveEmailVariables(emailPanel.corpo)}</pre><div className="panel-actions"><button onClick={()=>navigator.clipboard.writeText(resolveEmailVariables(emailPanel.titulo))}>COPIAR TÍTULO</button><button onClick={()=>navigator.clipboard.writeText(resolveEmailVariables(emailPanel.corpo))}>COPIAR TEXTO</button></div></aside>}
    {myHistoryOpen&&<MyHistoryPanel onClose={()=>setMyHistoryOpen(false)}/>}
    {profileSwitch&&<div className="modal-backdrop" onClick={()=>setProfileSwitch(false)}><div className="day-modal profile-switch-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><strong>TROCAR PERFIL</strong><button onClick={()=>setProfileSwitch(false)}>✕</button></div><p>O expediente continua na mesma data. Marcações comuns serão preservadas.</p><div className="profile-list">{profiles.map((p:any)=><button disabled={busy||state?.perfil.id===p.id} key={p.id} onClick={()=>void switchProfile(p.id)}>{p.nome}</button>)}{geralHasTasks&&<button disabled={busy||state?.perfil.id==="GERAL"} onClick={()=>void switchProfile("GERAL")}>GERAL</button>}</div></div></div>}
    {taskPanel&&(expansionMode==="EXPANSÃO"?<div className={`side-panel ${expansionPosition}`}><button className="close-panel" onClick={()=>setTaskPanel(null)}>✕</button><h2>CRIAÇÃO — {taskPanel.nome}</h2><p>Consultas, filtros, datas e arquivos a baixar.</p><textarea className="creation-editor" value={normalizeTaskCreationText(taskPanel.criacao??"")} disabled={busy} onChange={e=>setTaskPanel({...taskPanel,criacao:e.target.value})}/><AttachmentPanel targetType="task-creation" targetId={taskPanel.id} canUpload={firebaseAccess?.user?.role==="admin" || firebaseAccess?.user?.isSupervisor===true}/><div className="panel-actions"><button disabled={busy} onClick={()=>void saveTaskCreation(taskPanel,normalizeTaskCreationText(taskPanel.criacao??""))}>SALVAR</button><button disabled={busy} onClick={()=>void resetTaskText(taskPanel,"criacao",()=>setTaskPanel(null))}>REDEFINIR PARA PADRÃO</button><button onClick={()=>setTaskPanel(null)}>FECHAR</button></div></div>:<div className="modal-backdrop" onClick={()=>setTaskPanel(null)}><div className="day-modal creation-popup" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>CRIAÇÃO — {taskPanel.nome}</h2><button onClick={()=>setTaskPanel(null)}>✕</button></div><p>Consultas, filtros, datas e arquivos a baixar.</p><textarea className="creation-editor" value={normalizeTaskCreationText(taskPanel.criacao??"")} disabled={busy} onChange={e=>setTaskPanel({...taskPanel,criacao:e.target.value})}/><AttachmentPanel targetType="task-creation" targetId={taskPanel.id} canUpload={firebaseAccess?.user?.role==="admin" || firebaseAccess?.user?.isSupervisor===true}/><div className="panel-actions"><button disabled={busy} onClick={()=>void saveTaskCreation(taskPanel,normalizeTaskCreationText(taskPanel.criacao??""))}>SALVAR</button><button disabled={busy} onClick={()=>void resetTaskText(taskPanel,"criacao",()=>setTaskPanel(null))}>REDEFINIR PARA PADRÃO</button><button onClick={()=>setTaskPanel(null)}>FECHAR</button></div></div></div>)}
    {roteiroPanel&&<RoteiroEditor taskId={roteiroPanel.id} canUploadAttachments={firebaseAccess?.user?.role==="admin" || firebaseAccess?.user?.isSupervisor===true} initial={roteiroPanel.roteiro} presentation={expansionMode==="EXPANSÃO"?"side":"popup"} sidePosition={expansionPosition} onCancel={()=>setRoteiroPanel(null)} onReset={()=>void resetTaskText(roteiroPanel,"roteiro",()=>setRoteiroPanel(null))} onSave={(v:any)=>void saveTaskRoteiro(roteiroPanel,v)}/>}

    {dayPanel&&<div className="modal-backdrop" onClick={()=>setDayPanel(null)}><div className="day-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><div className="date">{brDate(dayPanel)}</div><div className="profile">{state?.data===dayPanel?"EXPEDIENTE EM PRODUÇÃO":"DATA"}</div></div><button onClick={()=>setDayPanel(null)}>✕</button></div>{state?.data===dayPanel&&<button className="primary-wide" onClick={()=>{setDayPanel(null);setTab("tarefas");}}>IR PARA TAREFAS</button>}<h3>HISTÓRICO</h3>{versions.length===0?<p>SEM REGISTRO HISTÓRICO.</p>:<div className="version-list">{versions.map(v=><button key={v.versao} onClick={()=>void openVersion(v.versao)}>R{String(v.versao).padStart(3,"0")}</button>)}</div>}{historyRecord&&<div className="history-view"><div className="history-head"><strong>REGISTRO HISTÓRICO — R{String(historyRecord.versao).padStart(3,"0")}</strong>{historyMode==="view"&&<button onClick={()=>setHistoryMode("edit")}>EDITAR</button>}</div><div className="profile">{historyRecord.perfil.nome}</div>{historyRecord.tarefas.map((t:any)=><div className="history-task" key={t.id}><label><input type="checkbox" disabled={historyMode!=="edit"||busy} checked={t.concluida} onChange={e=>editHistoryTask(t.id,e.target.checked)}/><span className={t.concluida?"done":""}>{t.nome}</span></label>{t.emailsVinculados.map((e:any)=><label className="email-row" key={e.id}><input type="checkbox" disabled={historyMode!=="edit"||busy} checked={e.concluido} onChange={ev=>editHistoryEmail(e.id,ev.target.checked)}/><span>{e.nome}</span></label>)}</div>)}{historyRecord.emailsGlobais.map((e:any)=><label className="email-row" key={`g-${e.id}`}><input type="checkbox" disabled={historyMode!=="edit"||busy} checked={e.concluido} onChange={ev=>editHistoryEmail(e.id,ev.target.checked)}/><span>{e.nome}</span></label>)}<AttendanceRowsList rows={historyRecord.atendimentos ?? []}/><label className="observation"><span>OBSERVAÇÃO</span><textarea disabled={historyMode!=="edit"||busy} value={historyRecord.observacao} onChange={e=>setHistoryRecord((r:any)=>({...r,observacao:e.target.value}))}/></label>{historyMode==="edit"&&<div className="modal-actions"><button onClick={()=>{setHistoryRecord(historySource);setHistoryMode("view")}}>CANCELAR</button><button className="conclude" disabled={busy} onClick={()=>void saveErrata()}>SALVAR ERRATA</button></div>}</div>}</div></div>}
  </div>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><AppErrorBoundary><App /></AppErrorBoundary></StrictMode>);
