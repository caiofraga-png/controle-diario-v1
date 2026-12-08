import { useEffect, useState } from "react";
import {
  approveAccessRequest,
  getAllowedDomains,
  listAccessRequests,
  listOrganizationalUsers,
  listSectors,
  listContacts,
  rejectAccessRequest,
  saveAllowedDomains,
  saveContact,
  saveSector,
  deactivateContact,
  deactivateSector,
  setAccountStatus,
  updateOrganizationalUser,
} from "../web/firebaseAdminService";
import type { OrganizationalContact, OrganizationalSector, OrganizationalUser } from "../shared/types/organization";
import { signInWithCorporateGoogle, signOutCorporateGoogle } from "../web/firebaseAuthService";
import { FirebasePersonalDataService } from "../web/firebasePersonalDataService";
import { loadSharedTaskCatalog, saveSharedTaskCatalog } from "../web/firebaseSharedTaskCatalogService";
import { runInstitutionalCatalogAudit } from "../web/firebaseCatalogAuditService";
import { exportAdministrativeBackup, inspectAdministrativeBackup, restoreAdministrativeBackup, type BackupInspection } from "../web/firebaseAdminBackupService";

type RequestItem = { id: string; uid?: string; email?: string; status?: string };

export default function FirebaseAdminPanel() {
  const [authorized, setAuthorized] = useState(false);
  const [isAdministrator, setIsAdministrator] = useState(false);
  const [signedEmail, setSignedEmail] = useState("");
  const [requests, setRequests] = useState<RequestItem[]>([]);
  const [users, setUsers] = useState<OrganizationalUser[]>([]);
  const [sectors, setSectors] = useState<OrganizationalSector[]>([]);
  const [contacts, setContacts] = useState<OrganizationalContact[]>([]);
  const [domains, setDomains] = useState("");
  const [selected, setSelected] = useState("");
  const [login, setLogin] = useState("");
  const [agent, setAgent] = useState("");
  const [sectorId, setSectorId] = useState("");
  const [contactId, setContactId] = useState("");
  const [sectorName, setSectorName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactSector, setContactSector] = useState("");
  const [managedUserId, setManagedUserId] = useState("");
  const [managedSectorId, setManagedSectorId] = useState("");
  const [managedContactId, setManagedContactId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalogProfiles, setCatalogProfiles] = useState<Array<{ id: string; nome: string; ativo: boolean }>>([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogPreflight, setCatalogPreflight] = useState<string>("");
  const [catalogAuditReport, setCatalogAuditReport] = useState<string>("");
  const [backupPassword, setBackupPassword] = useState("");
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupInspection | null>(null);
  const [lastBackupExport, setLastBackupExport] = useState<{ fileName: string; createdAt: string } | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("controle-diario:last-admin-backup-export");
      if (!saved) return;
      const parsed = JSON.parse(saved) as { fileName?: unknown; createdAt?: unknown };
      if (typeof parsed.fileName === "string" && typeof parsed.createdAt === "string"
        && Number.isFinite(Date.parse(parsed.createdAt))) {
        setLastBackupExport({ fileName: parsed.fileName, createdAt: parsed.createdAt });
      }
    } catch {
      // O lembrete é apenas local; a indisponibilidade do armazenamento não bloqueia a administração.
    }
  }, []);

  const backupExportedToday = lastBackupExport
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(lastBackupExport.createdAt))
      === new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date())
    : false;

  async function refresh() {
    setBusy(true);
    setMessage("");
    try {
      const [r, u, s, c, d, catalog] = await Promise.all([
        listAccessRequests(), listOrganizationalUsers(), listSectors(), listContacts(), getAllowedDomains(), loadSharedTaskCatalog(),
      ]);
      setRequests(r as RequestItem[]);
      setUsers(u);
      setSectors(s);
      setContacts(c);
      setDomains(d.join("\n"));
      setCatalogReady(Boolean(catalog));
      setCatalogProfiles((catalog?.perfis.perfis ?? []).filter((profile) => profile.ativo).map((profile) => ({ id: profile.id, nome: profile.nome, ativo: profile.ativo })));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível carregar os dados administrativos.");
    } finally {
      setBusy(false);
    }
  }

  async function signInAdmin() {
    setBusy(true);
    setMessage("");
    try {
      const result = await signInWithCorporateGoogle();
      if (result.status !== "approved" || (result.user.role !== "admin" && !result.user.isSupervisor)) {
        await signOutCorporateGoogle();
        setAuthorized(false);
        setIsAdministrator(false);
        setMessage("Esta conta não possui privilégios de Supervisão ou Administração aprovados.");
        return;
      }
      setAuthorized(true);
      setIsAdministrator(result.user.role === "admin");
      setSignedEmail(result.user.email);
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível autenticar o administrador.");
    } finally { setBusy(false); }
  }

  useEffect(() => { /* Administrative data is loaded only after role verification. */ }, []);

  function chooseRequest(item: RequestItem) {
    setSelected(item.id);
    setLogin((item.email ?? "").split("@")[0] ?? "");
    setAgent("");
    setSectorId(sectors.find((sector) => sector.active)?.id ?? "");
    setContactId("");
  }

  async function approve() {
    const item = requests.find((request) => request.id === selected);
    if (!item?.email || !item.uid || !login.trim() || !agent.trim() || !sectorId || !contactId) {
      setMessage("Preencha Login, Agente, Setor e Contato antes de aprovar.");
      return;
    }
    setBusy(true);
    try {
      await approveAccessRequest({ uid: item.uid, email: item.email, login, agent, sectorId, contactId });
      setMessage("Solicitação aprovada. O colaborador já possui cadastro organizacional.");
      setSelected("");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao aprovar a solicitação.");
    } finally { setBusy(false); }
  }

  async function reject(item: RequestItem) {
    setBusy(true);
    try { await rejectAccessRequest(item.id); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao rejeitar a solicitação."); }
    finally { setBusy(false); }
  }

  async function saveDomains() {
    setBusy(true);
    try {
      await saveAllowedDomains(domains.split(/[\n,;]+/));
      setMessage("Domínios permitidos salvos.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao salvar domínios."); }
    finally { setBusy(false); }
  }

  async function initializeOrganizationStructure() {
    const source = [
      { name: "BACKOFFICE", contacts: ["BACKOFFICE ANALISTA 📈", "BACKOFFICE COMERCIAL 📈", "BACKOFFICE DADOS 📈", "BACKOFFICE SAC 📈", "ESTAGIARIOS BACK 📈"] },
      { name: "BETA", contacts: ["BETA"] },
      { name: "CHATBOT 📲", contacts: ["CHATBOT 📲"] },
      { name: "CHATBOT 🛒", contacts: ["CHATBOT 🛒"] },
      { name: "COMERCIAL 🛒", contacts: ["ATIVO 🛒", "ESTAGIARIOS 🛒", "MIDIAS SOCIAIS 🛒", "RECEPTIVO 🛒"] },
      { name: "DESENVOLVIMENTO", contacts: ["DESENVOLVIMENTO"] },
      { name: "DIVULGAÇÃO/MARKETING", contacts: ["DIVULGAÇÃO/MARKETING"] },
      { name: "ESTOQUE", contacts: ["ESTOQUE"] },
      { name: "FINANCEIRO 💰", contacts: ["ADM COBRANÇA 💰", "ADM RETENÇÃO 💰", "ADM UPGRADE 💰", "FINANCEIRO COBRANÇA 💰", "FINANCEIRO LIGAÇÃO 💰", "FINANCEIRO RETENÇÃO 💰"] },
      { name: "LOGISTICA 🛃", contacts: ["LOGISTICA 🛃"] },
      { name: "LOJA 🏦", contacts: ["LOJA - ITB 🏦", "LOJA - MGE 🏦", "LOJA - MRC 🏦", "LOJA - RIB 🏦"] },
      { name: "PABX URA 🎯", contacts: ["PABX URA 🎯"] },
      { name: "QUIOSQUE ⛩️", contacts: ["QUIOSQUE NITEROI ⛩️"] },
      { name: "SAC", contacts: ["SAC"] },
      { name: "SITE", contacts: ["SITE"] },
      { name: "SITE VENDAS 🚀", contacts: ["SITE VENDAS 🚀"] },
      { name: "SUP/FIN CHAT 💻", contacts: ["SUP/FIN CHAT 💻"] },
      { name: "SUPORTE 🛠️", contacts: ["SUPORTE LIGAÇÃO 🛠️"] },
      { name: "TATICO 🐉", contacts: ["TATICO 🐉"] },
      { name: "UPCALL 📞", contacts: ["UPCALL 📞"] },
      { name: "ZOOM", contacts: ["AGENTE TERCEIRIZADA ZOOM", "REPRESENTANTE COMERCIAL"] },
    ];
    const normalize = (value: string) => value.trim().toLocaleLowerCase("pt-BR");
    setBusy(true);
    setMessage("");
    try {
      const existingSectors = [...sectors];
      const existingContacts = [...contacts];
      let sectorsCreated = 0;
      let contactsCreated = 0;
      for (const item of source) {
        const foundSector = existingSectors.find((candidate) => normalize(candidate.name) === normalize(item.name));
        let sector: OrganizationalSector;
        if (foundSector) {
          sector = foundSector;
        } else {
          const id = await saveSector({ id: "", name: item.name, active: true });
          const now = new Date().toISOString();
          sector = { id, name: item.name, active: true, createdAt: now, updatedAt: now };
          existingSectors.push(sector);
          sectorsCreated += 1;
        }
        for (const contactName of item.contacts) {
          const exists = existingContacts.some((candidate) =>
            candidate.sectorId === sector.id && normalize(candidate.name) === normalize(contactName)
          );
          if (!exists) {
            const id = await saveContact({ id: "", sectorId: sector.id, name: contactName, active: true });
            const now = new Date().toISOString();
            existingContacts.push({ id, sectorId: sector.id, name: contactName, active: true, createdAt: now, updatedAt: now });
            contactsCreated += 1;
          }
        }
      }
      setMessage(`Estrutura organizacional conferida. ${sectorsCreated} setores e ${contactsCreated} contatos adicionados; registros existentes foram preservados.`);
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao cadastrar a estrutura organizacional.");
    } finally {
      setBusy(false);
    }
  }

  async function addSector() {
    if (!sectorName.trim()) return;
    setBusy(true);
    try {
      const editId = managedSectorId;
      await saveSector({ id: editId, name: sectorName.trim(), active: sectors.find((sector) => sector.id === editId)?.active ?? true });
      setSectorName("");
      setManagedSectorId("");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao salvar setor."); }
    finally { setBusy(false); }
  }

  async function addContact() {
    if (!contactName.trim() || !contactSector) return;
    setBusy(true);
    try {
      const editId = managedContactId;
      await saveContact({ id: editId, name: contactName.trim(), sectorId: contactSector, active: contacts.find((contact) => contact.id === editId)?.active ?? true });
      setContactName("");
      setManagedContactId("");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao salvar contato."); }
    finally { setBusy(false); }
  }

  async function changeStatus(user: OrganizationalUser, status: "approved" | "blocked") {
    setBusy(true);
    try { await setAccountStatus(user.uid, status); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao atualizar a conta."); }
    finally { setBusy(false); }
  }

  async function auditInstitutionalCatalog() {
    if (!isAdministrator) {
      setMessage("A auditoria completa do catálogo é exclusiva de administradores.");
      return;
    }
    setBusy(true);
    setMessage("");
    setCatalogAuditReport("");
    try {
      const report = await runInstitutionalCatalogAudit();
      setCatalogAuditReport(report);
      setMessage("Auditoria concluída. Nenhum dado foi alterado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao auditar o catálogo institucional.");
    } finally {
      setBusy(false);
    }
  }

  async function inspectSharedCatalogSource() {
    setBusy(true);
    setMessage("");
    setCatalogPreflight("");
    try {
      const config = await new FirebasePersonalDataService().loadConfiguration();
      if (!config) throw new Error("Não foi encontrada uma configuração pessoal para conferir.");
      const tasks = config.tarefas.tarefas;
      const profiles = config.perfis.perfis;
      const emails = config.email.emails;
      const taskIds = new Set(tasks.map((item) => item.id));
      const profileIds = new Set(profiles.map((item) => item.id));
      const emailIds = new Set(emails.map((item) => item.id));
      const issues: string[] = [];
      const duplicateNames = (items: Array<{id:string;nome:string}>, label:string) => {
        const seen = new Map<string,string>();
        for (const item of items) {
          const key = item.nome.trim().toLocaleLowerCase();
          const previous = seen.get(key);
          if (previous) issues.push(`${label}: nome repetido "${item.nome}" (IDs ${previous} e ${item.id}).`);
          else seen.set(key,item.id);
        }
      };
      duplicateNames(tasks,"Tarefa");
      duplicateNames(profiles,"Perfil");
      duplicateNames(emails,"E-mail");
      for (const task of tasks) for (const id of task.emailsVinculados ?? []) {
        if (!emailIds.has(id) && id !== `${task.id}_EMAIL`) issues.push(`Tarefa ${task.id}: e-mail vinculado inexistente (${id}).`);
      }
      for (const profile of profiles) for (const id of profile.tarefas ?? []) {
        if (!taskIds.has(id)) issues.push(`Perfil ${profile.id}: tarefa inexistente (${id}).`);
      }
      for (const email of emails) for (const id of email.perfisVinculados ?? []) {
        if (!profileIds.has(id)) issues.push(`E-mail ${email.id}: perfil vinculado inexistente (${id}).`);
      }
      for (const id of config.email.emailsGlobais ?? []) if (!emailIds.has(id)) issues.push(`Compilação global: e-mail inexistente (${id}).`);
      for (const id of config.layout.ordemPerfis ?? []) if (!profileIds.has(id)) issues.push(`Layout: perfil inexistente na ordem (${id}).`);
      for (const [profileId, order] of Object.entries(config.layout.ordemTarefas ?? {})) {
        if (profileId !== "GERAL" && !profileIds.has(profileId)) issues.push(`Layout: perfil inexistente na ordem de tarefas (${profileId}).`);
        for (const id of order) if (!taskIds.has(id)) issues.push(`Layout: tarefa inexistente na ordem (${profileId}: ${id}).`);
      }
      const count = (items: Array<{ativo:boolean}>) => ({ total:items.length, active:items.filter(x=>x.ativo).length, inactive:items.filter(x=>!x.ativo).length });
      const t=count(tasks), p=count(profiles), e=count(emails);
      const report = [
        "RELATÓRIO DE CONFERÊNCIA — FONTE PROPOSTA PARA O CATÁLOGO COMPARTILHADO",
        "MODO SOMENTE LEITURA: nenhum dado foi gravado, alterado ou inicializado.",
        "",
        `TAREFAS: ${t.total} total | ${t.active} ativas | ${t.inactive} inativas`,
        `PERFIS: ${p.total} total | ${p.active} ativos | ${p.inactive} inativos`,
        `E-MAILS: ${e.total} total | ${e.active} ativos | ${e.inactive} inativos`,
        `E-MAILS NA COMPILAÇÃO GLOBAL: ${config.email.emailsGlobais.length}`,
        `ORDEM DE PERFIS CONFIGURADA: ${config.layout.ordemPerfis.length} itens`,
        `GRUPOS DE ORDEM DE TAREFAS: ${Object.keys(config.layout.ordemTarefas).length}`,
        "",
        issues.length ? `PONTOS PARA REVISÃO (${issues.length}):` : "PONTOS PARA REVISÃO: nenhum vínculo ou nome duplicado foi identificado pelas verificações automáticas.",
        ...issues.map((item,index)=>`${index+1}. ${item}`),
        "",
        "O layout listado pertence à conta consultada e NÃO será copiado para o catálogo compartilhado; cada colaborador manterá seu próprio layout.",
        "A inicialização permanece bloqueada até a revisão e autorização expressa."
      ].join("\\n");
      setCatalogPreflight(report);
      setMessage("Conferência concluída. Nenhum dado foi alterado.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao conferir a configuração."); }
    finally { setBusy(false); }
  }

  async function initializeSharedCatalog() {
    if (!catalogPreflight.includes("PONTOS PARA REVISÃO: nenhum")) {
      setMessage("Gere uma nova conferência sem pontos de revisão antes de inicializar o catálogo.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const config = await new FirebasePersonalDataService().loadConfiguration();
      if (!config) throw new Error("Não foi encontrada a configuração pessoal aprovada para inicialização.");
      await saveSharedTaskCatalog(config);
      setCatalogPreflight("");
      setMessage("Catálogo compartilhado inicializado com sucesso. O layout pessoal não foi copiado.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao inicializar o catálogo compartilhado.");
    } finally {
      setBusy(false);
    }
  }

  async function exportBackup() {
    if (!isAdministrator) {
      setMessage("A exportação integral é exclusiva de administradores.");
      return;
    }
    if (backupPassword.length < 12) {
      setMessage("Defina uma senha com pelo menos 12 caracteres.");
      return;
    }
    if (backupPassword !== backupPasswordConfirm) {
      setMessage("As senhas informadas não coincidem.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await exportAdministrativeBackup(backupPassword);
      const exportRecord = { fileName: result.fileName, createdAt: new Date().toISOString() };
      setLastBackupExport(exportRecord);
      try {
        window.localStorage.setItem("controle-diario:last-admin-backup-export", JSON.stringify(exportRecord));
      } catch {
        // A exportação foi gerada; apenas o lembrete local não pôde ser salvo.
      }
      setMessage(`Arquivo criptografado gerado: ${result.fileName}. ${result.documentCount} documentos de ${result.userCount} usuários incluídos. Guarde o arquivo em local corporativo autorizado.`);
      setBackupPassword("");
      setBackupPasswordConfirm("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível gerar o backup administrativo.");
    } finally {
      setBusy(false);
    }
  }

  async function inspectBackup() {
    if (!isAdministrator) {
      setMessage("A restauração é exclusiva de administradores.");
      return;
    }
    if (!restoreFile || !restorePassword) {
      setMessage("Selecione o arquivo e informe a senha do backup.");
      return;
    }
    setBusy(true);
    setMessage("");
    setRestorePreview(null);
    try {
      const preview = await inspectAdministrativeBackup(restoreFile, restorePassword);
      setRestorePreview(preview);
      setMessage("Backup descriptografado e validado. Nenhum dado foi gravado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível validar o backup.");
    } finally {
      setBusy(false);
    }
  }

  async function restoreBackup() {
    if (!isAdministrator || !restorePreview) {
      setMessage("Valide um backup antes de iniciar a restauração.");
      return;
    }
    const confirmation = window.prompt("A RESTAURAÇÃO CRIARÁ SOMENTE DOCUMENTOS AUSENTES. REGISTROS EXISTENTES NÃO SERÃO ALTERADOS. Para confirmar, digite RESTAURAR.");
    if (confirmation !== "RESTAURAR") {
      setMessage("Restauração cancelada. Nenhum dado foi alterado.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await restoreAdministrativeBackup(restorePreview);
      setMessage("Restauração concluída. " + result.restoredCount + " documentos restaurados; " + result.skippedCount + " já existiam e foram preservados. A operação foi registrada na auditoria administrativa.");
      setRestorePreview(null);
      setRestoreFile(null);
      setRestorePassword("");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha durante a restauração. Consulte a auditoria administrativa.");
    } finally {
      setBusy(false);
    }
  }
  async function saveUser(user: OrganizationalUser) {
    setBusy(true);
    try {
      await updateOrganizationalUser(user.uid, {
        login: user.login, agent: user.agent, sectorId: user.sectorId, contactId: user.contactId,
        isSupervisor: user.isSupervisor, allowedProfileIds: user.allowedProfileIds ?? [],
      });
      setMessage("Cadastro atualizado.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao atualizar cadastro."); }
    finally { setBusy(false); }
  }

  return <main className="card" style={{ display: "grid", gap: 24 }}>
    <header>
      <h2>Gestão do Controle Diário</h2>
      <p>Supervisores gerenciam colaboradores, setores, contatos e perfis. Administradores mantêm também as configurações exclusivas do sistema. Expedientes são somente para consulta gerencial.</p>
      {!authorized
        ? <button type="button" disabled={busy} onClick={() => void signInAdmin()}>Acessar administração</button>
        : <div><p>{isAdministrator ? "Administrador" : "Supervisor"} autenticado: {signedEmail}</p><button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar dados</button> <button type="button" disabled={busy} onClick={() => { void signOutCorporateGoogle(); setAuthorized(false); setIsAdministrator(false); setSignedEmail(""); }}>Sair da administração</button></div>}
    </header>
    {message && <p role="status" className="system-message">{message}</p>}
    {!authorized ? <p>Entre com uma conta previamente aprovada com privilégios administrativos para acessar esta área.</p> : <>

    <section>
      <h3>Solicitações de acesso</h3>
      {requests.filter((item) => item.status !== "rejected" && item.status !== "approved").length === 0
        ? <p>Nenhuma solicitação pendente.</p>
        : requests.filter((item) => item.status !== "rejected" && item.status !== "approved").map((item) =>
          <div key={item.id} style={{ borderTop: "1px solid #ddd", padding: 12, display: "grid", gap: 8 }}>
            <strong>{item.email ?? item.id}</strong>
            <span>Status: {item.status ?? "pending"}</span>
            <button type="button" onClick={() => chooseRequest(item)}>Cadastrar e aprovar</button>
            <button type="button" disabled={busy} onClick={() => void reject(item)}>Rejeitar</button>
          </div>)}
      {selected && <div style={{ display: "grid", gap: 8, maxWidth: 560, padding: 12 }}>
        <h4>Cadastro do colaborador</h4>
        <label>Login <input value={login} onChange={(event) => setLogin(event.target.value)} /></label>
        <label>Agente <input value={agent} onChange={(event) => setAgent(event.target.value)} /></label>
        <label>Setor <select value={sectorId} onChange={(event) => { setSectorId(event.target.value); setContactId(""); }}>
          <option value="">Selecione</option>{sectors.filter((sector) => sector.active || sector.id === contactSector).map((sector) => <option key={sector.id} value={sector.id}>{sector.name}{sector.active ? "" : " (inativo)"}</option>)}
        </select></label>
        <label>Contato <select value={contactId} onChange={(event) => setContactId(event.target.value)}>
          <option value="">Selecione</option>{contacts.filter((contact) => contact.active && contact.sectorId === sectorId).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
        </select></label>
        <button type="button" disabled={busy} onClick={() => void approve()}>Aprovar colaborador</button>
      </div>}
    </section>

    <section>
      <h3>Catálogo compartilhado de perfis</h3>
      <p>O catálogo é comum à organização. A configuração de layout continua individual. A inicialização usa a configuração atual da conta gerencial autenticada e não substitui o histórico.</p>
      {isAdministrator && <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
        <p>A segunda auditoria confere os layouts pessoais diretamente contra o catálogo institucional. As configurações antigas são exibidas apenas para comparação. Esta operação é exclusivamente de leitura.</p>
        <button type="button" disabled={busy || !catalogReady} onClick={() => void auditInstitutionalCatalog()}>Executar segunda auditoria de layouts (somente leitura)</button>
        {!catalogReady && <small>Inicialize o catálogo institucional antes de executar a comparação.</small>}
        {catalogAuditReport && <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 520, overflow: "auto", padding: 12, border: "1px solid #ccc", borderRadius: 8 }}>{catalogAuditReport}</pre>}
      </div>}
      {catalogReady
        ? <p>Catálogo compartilhado carregado: {catalogProfiles.length} perfis ativos.</p>
        : <><p>Nenhum catálogo compartilhado foi inicializado. Antes de qualquer gravação, gere e revise o relatório da configuração desta conta.</p><button type="button" disabled={busy} onClick={() => void inspectSharedCatalogSource()}>Conferir configuração (somente leitura)</button></>}
      {catalogPreflight && <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: 12, border: "1px solid #ccc", borderRadius: 8 }}>{catalogPreflight}</pre>}
      {!catalogReady && catalogPreflight.includes("PONTOS PARA REVISÃO: nenhum") && <button type="button" disabled={busy} onClick={() => void initializeSharedCatalog()}>Inicializar catálogo compartilhado</button>}
    </section>

    <section>
      <h3>Colaboradores</h3>
      <p>Selecione um colaborador para consultar ou editar o cadastro.</p>
      <label style={{ display: "grid", gap: 6, maxWidth: 560 }}>Selecionar colaborador
        <select value={managedUserId} onChange={(event) => setManagedUserId(event.target.value)}>
          <option value="">Escolha um colaborador…</option>
          {users.map((user) => <option key={user.uid} value={user.uid}>{user.agent || user.email} · {user.email} · {user.status === "blocked" ? "Bloqueado" : "Ativo"}</option>)}
        </select>
      </label>
      {(() => { const user = users.find((item) => item.uid === managedUserId); return user ? <div style={{ border: "1px solid var(--border-color, #cbd5ce)", borderRadius: 10, padding: 16, marginTop: 12, display: "grid", gap: 10, maxWidth: 680 }}>
        <strong>{user.agent || user.email}</strong>
        <small>{user.email} · {user.status} · {user.role}</small>
        <label>Login <input value={user.login} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, login: event.target.value } : item))} /></label>
        <label>Agente <input value={user.agent} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, agent: event.target.value } : item))} /></label>
        <label>Setor <select value={user.sectorId} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, sectorId: event.target.value, contactId: "" } : item))}>
          <option value="">Selecione</option>{sectors.filter((sector) => sector.active).map((sector) => <option key={sector.id} value={sector.id}>{sector.name}</option>)}
        </select></label>
        <label>Contato <select value={user.contactId} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, contactId: event.target.value } : item))}>
          <option value="">Selecione</option>{contacts.filter((contact) => contact.active && contact.sectorId === user.sectorId).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
        </select></label>
        {isAdministrator && <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={Boolean(user.isSupervisor)} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, isSupervisor: event.target.checked } : item))} />
          Supervisor — gerencia colaboradores e expedientes de todos os setores
        </label>}
        {!isAdministrator && user.isSupervisor && <small>Este colaborador também possui privilégio de supervisão. Somente um administrador pode alterar esse privilégio.</small>}
        <fieldset style={{ display: "grid", gap: 6 }}>
          <legend>Perfis que este colaborador pode selecionar</legend>
          {catalogProfiles.length === 0 ? <small>Inicialize o catálogo compartilhado para atribuir perfis.</small> : catalogProfiles.map((profile) => (
            <label key={profile.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={(user.allowedProfileIds ?? []).includes(profile.id)} onChange={(event) => setUsers((items) => items.map((item) => item.uid === user.uid ? { ...item, allowedProfileIds: event.target.checked ? [...new Set([...(item.allowedProfileIds ?? []), profile.id])] : (item.allowedProfileIds ?? []).filter((id) => id !== profile.id) } : item))} />
              {profile.nome}
            </label>
          ))}
        </fieldset>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" disabled={busy} onClick={() => void saveUser(user)}>Salvar cadastro</button>
          {isAdministrator && (user.status === "blocked"
            ? <button type="button" disabled={busy} onClick={() => void changeStatus(user, "approved")}>Reativar conta</button>
            : <button type="button" disabled={busy || user.role === "admin"} onClick={() => void changeStatus(user, "blocked")}>Bloquear conta</button>)}
          {!isAdministrator && <small>Bloqueio e reativação de contas são ações exclusivas de administradores.</small>}
        </div>
      </div> : <p>Nenhum colaborador selecionado.</p>; })()}
    </section>

    <section>
      <h3>Setores</h3>
      <p>{sectors.length} setores cadastrados.</p>
      <button type="button" disabled={busy} onClick={() => void initializeOrganizationStructure()}>Conferir / cadastrar lista inicial de setores e contatos</button>
      <label style={{ display: "grid", gap: 6, maxWidth: 560, marginTop: 12 }}>Selecionar setor
        <select value={managedSectorId} onChange={(event) => { setManagedSectorId(event.target.value); const item = sectors.find((sector) => sector.id === event.target.value); setSectorName(item?.name ?? ""); }}>
          <option value="">Escolha um setor…</option>{sectors.map((sector) => <option key={sector.id} value={sector.id}>{sector.name}{sector.active ? "" : " (inativo)"}</option>)}
        </select>
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <input aria-label="Nome do setor" placeholder="Nome do novo setor ou edição" value={sectorName} onChange={(event) => setSectorName(event.target.value)} />
        <button type="button" disabled={busy || !sectorName.trim()} onClick={() => void addSector()}>{managedSectorId ? "Salvar setor" : "Adicionar setor"}</button>
        {managedSectorId && sectors.find((sector) => sector.id === managedSectorId)?.active && <button type="button" disabled={busy} onClick={() => { if (window.confirm("Desativar este setor? O cadastro e o histórico serão preservados. Colaboradores vinculados precisarão ser transferidos para um setor ativo para iniciar novos expedientes.")) void deactivateSector(managedSectorId).then(() => { setManagedSectorId(""); setSectorName(""); setMessage("Setor desativado. O histórico foi preservado."); return refresh(); }).catch(e => setMessage(e instanceof Error ? e.message : "Falha ao desativar setor.")); }}>Desativar setor</button>}
         {managedSectorId && !sectors.find((sector) => sector.id === managedSectorId)?.active && <button type="button" disabled={busy} onClick={() => { if (window.confirm("Reativar este setor? Ele voltará a ficar disponível para novos vínculos.")) void saveSector({ id: managedSectorId, name: sectorName.trim(), active: true }).then(() => { setManagedSectorId(""); setSectorName(""); setMessage("Setor reativado."); return refresh(); }).catch(e => setMessage(e instanceof Error ? e.message : "Falha ao reativar setor.")); }}>Reativar setor</button>}
        {managedSectorId && <button type="button" disabled={busy} onClick={() => { setManagedSectorId(""); setSectorName(""); }}>Cancelar</button>}
      </div>
    </section>

    <section>
      <h3>Contatos</h3>
      <p>{contacts.length} contatos cadastrados.</p>
      <label style={{ display: "grid", gap: 6, maxWidth: 560 }}>Selecionar contato
        <select value={managedContactId} onChange={(event) => { setManagedContactId(event.target.value); const item = contacts.find((contact) => contact.id === event.target.value); setContactName(item?.name ?? ""); setContactSector(item?.sectorId ?? ""); }}>
          <option value="">Escolha um contato…</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name} — {sectors.find((sector) => sector.id === contact.sectorId)?.name ?? "Setor não encontrado"}</option>)}
        </select>
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <select aria-label="Setor do contato" value={contactSector} disabled={Boolean(managedContactId)} onChange={(event) => setContactSector(event.target.value)}>
          <option value="">Setor do contato</option>{sectors.filter((sector) => sector.active).map((sector) => <option key={sector.id} value={sector.id}>{sector.name}</option>)}
        </select>
        <input aria-label="Nome do contato" placeholder="Nome do novo contato ou edição" value={contactName} onChange={(event) => setContactName(event.target.value)} />
        {managedContactId && <small>O setor de um contato existente não pode ser alterado. Para mudar a estrutura, crie um novo contato, transfira os colaboradores e desative o anterior.</small>}
        <button type="button" disabled={busy || !contactName.trim() || !contactSector} onClick={() => void addContact()}>{managedContactId ? "Salvar contato" : "Adicionar contato"}</button>
        {managedContactId && contacts.find((contact) => contact.id === managedContactId)?.active && <button type="button" disabled={busy} onClick={() => { if (window.confirm("Desativar este contato? O cadastro e o histórico serão preservados. Colaboradores vinculados precisarão ser transferidos para um contato ativo para iniciar novos expedientes.")) void deactivateContact(managedContactId).then(() => { setManagedContactId(""); setContactName(""); setContactSector(""); setMessage("Contato desativado. O histórico foi preservado."); return refresh(); }).catch(e => setMessage(e instanceof Error ? e.message : "Falha ao desativar contato.")); }}>Desativar contato</button>}
         {managedContactId && !contacts.find((contact) => contact.id === managedContactId)?.active && <button type="button" disabled={busy || !sectors.find((sector) => sector.id === contactSector)?.active} onClick={() => { if (window.confirm("Reativar este contato? Ele voltará a ficar disponível para novos vínculos.")) void saveContact({ id: managedContactId, name: contactName.trim(), sectorId: contactSector, active: true }).then(() => { setManagedContactId(""); setContactName(""); setContactSector(""); setMessage("Contato reativado."); return refresh(); }).catch(e => setMessage(e instanceof Error ? e.message : "Falha ao reativar contato.")); }}>Reativar contato</button>}
        {managedContactId && <button type="button" disabled={busy} onClick={() => { setManagedContactId(""); setContactName(""); setContactSector(""); }}>Cancelar</button>}
      </div>
    </section>

    <section>
      {isAdministrator && <><h3>Domínios empresariais permitidos</h3>
      <p>Um domínio permitido não aprova automaticamente uma conta; toda solicitação ainda depende de aprovação.</p>
      <textarea rows={4} value={domains} onChange={(event) => setDomains(event.target.value)} />
      <button type="button" disabled={busy} onClick={() => void saveDomains()}>Salvar domínios</button></>}
    </section>

    {isAdministrator && <section>
      <h3>Backup administrativo</h3>
      <p>Gera um arquivo JSON criptografado com os cadastros institucionais e os dados privados de todos os colaboradores, incluindo expedientes em andamento, históricos, configurações, preferências e personalizações. A exportação é somente leitura e não altera o Firestore.</p>
      <div role="status" style={{ border: "1px solid #cbd8ce", borderRadius: 8, padding: 12, display: "grid", gap: 6 }}>
        <strong>Rotina diária de backup</strong>
        {lastBackupExport
          ? <span>Última exportação gerada neste navegador: {new Date(lastBackupExport.createdAt).toLocaleString("pt-BR")} · {lastBackupExport.fileName}</span>
          : <span>Nenhuma exportação foi registrada neste navegador.</span>}
        <strong>{backupExportedToday ? "Uma exportação foi gerada hoje." : "A exportação de hoje ainda não foi registrada neste navegador."}</strong>
        <small>Este lembrete é local a este navegador e dispositivo. Ele registra apenas a geração do arquivo, não confirma que o download terminou nem que a cópia foi guardada fora do computador. Após gerar, confira o arquivo e armazene-o em local corporativo autorizado, sem custo adicional. A senha deve ficar separada.</small>
      </div>
      <label style={{ display: "grid", gap: 6, maxWidth: 420 }}>Senha de criptografia (mínimo de 12 caracteres)
        <input type="password" autoComplete="new-password" value={backupPassword} onChange={(event) => setBackupPassword(event.target.value)} />
      </label>
      <label style={{ display: "grid", gap: 6, maxWidth: 420 }}>Confirme a senha
        <input type="password" autoComplete="new-password" value={backupPasswordConfirm} onChange={(event) => setBackupPasswordConfirm(event.target.value)} />
      </label>
      <p><small>A senha não é enviada ao Firebase nem incluída no arquivo. Guarde-a em local seguro: sem ela, o conteúdo não poderá ser descriptografado.</small></p>
      <button type="button" disabled={busy || !backupPassword || !backupPasswordConfirm} onClick={() => void exportBackup()}>Gerar backup administrativo criptografado</button>
      <div style={{ borderTop: "1px solid #ddd", marginTop: 20, paddingTop: 16, display: "grid", gap: 10 }}>
        <h4>Conferir backup para restauração</h4>
        <p>Selecione um arquivo exportado anteriormente. A conferência descriptografa o conteúdo, valida a integridade e o projeto de origem e identifica documentos que já existem. Esta etapa é somente leitura.</p>
        <label style={{ display: "grid", gap: 6, maxWidth: 520 }}>Arquivo JSON do backup
          <input type="file" accept=".json,application/json" onChange={(event) => { setRestoreFile(event.target.files?.[0] ?? null); setRestorePreview(null); }} />
        </label>
        <label style={{ display: "grid", gap: 6, maxWidth: 420 }}>Senha do backup
          <input type="password" autoComplete="new-password" value={restorePassword} onChange={(event) => { setRestorePassword(event.target.value); setRestorePreview(null); }} />
        </label>
        <button type="button" disabled={busy || !restoreFile || !restorePassword} onClick={() => void inspectBackup()}>Validar arquivo e visualizar conflitos</button>
        {restorePreview && <div style={{ border: "1px solid #aaa", borderRadius: 8, padding: 12, display: "grid", gap: 8 }}>
          <strong>Prévia validada — nenhum dado foi alterado</strong>
          <span>Data: {new Date(restorePreview.createdAt).toLocaleString("pt-BR")}</span>
          <span>Responsável pelo backup: {restorePreview.createdBy}</span>
          <span>Projeto Firebase: {restorePreview.projectId}</span>
          <span>Colaboradores: {restorePreview.userCount} · Documentos: {restorePreview.documentCount}</span>
          <span>Documentos ausentes: {restorePreview.missingCount} · Já existentes: {restorePreview.existingCount}</span>
          <strong>Conteúdo por coleção</strong>
          <ul>{restorePreview.collections.map((item) => <li key={item.name}>{item.name}: {item.count}</li>)}</ul>
          {restorePreview.conflicts.length > 0 && <><strong>Conflitos encontrados (até 50 exibidos)</strong><ul>{restorePreview.conflicts.map((path) => <li key={path}><code>{path}</code></li>)}</ul></>}
          <p>Ao confirmar, somente documentos ausentes serão criados. Os existentes serão ignorados, sem sobrescrita ou exclusão. O histórico continuará imutável.</p><button type="button" disabled={busy || restorePreview.missingCount === 0} onClick={() => void restoreBackup()}>Restaurar documentos ausentes</button>
        </div>}
      </div>
    </section>}
    </>}
  </main>;
}
