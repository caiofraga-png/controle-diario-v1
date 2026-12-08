import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { requireFirebase } from "./firebaseClient";
import { loadSharedTaskCatalog } from "./firebaseSharedTaskCatalogService";
import { validateEmails, validatePerfis, validateTarefas } from "./dataRepository";

type CatalogItem = { id: string; nome?: string; tarefas?: string[]; emailsVinculados?: string[]; perfisVinculados?: string[] };

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !["updatedAt", "updatedByUid", "createdAt"].includes(key))
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function summarize(label: string, catalogItems: CatalogItem[], legacyItems: CatalogItem[]) {
  const catalog = new Map(catalogItems.map(item => [item.id, item]));
  const legacy = new Map(legacyItems.map(item => [item.id, item]));
  const onlyCatalog = [...catalog.keys()].filter(id => !legacy.has(id));
  const onlyLegacy = [...legacy.keys()].filter(id => !catalog.has(id));
  const divergent = [...catalog.keys()].filter(id => legacy.has(id) && stable(catalog.get(id)) !== stable(legacy.get(id)));
  return [
    `${label}: catálogo institucional ${catalog.size} | configurações antigas (IDs únicos) ${legacy.size}`,
    `  Somente no catálogo: ${onlyCatalog.length}${onlyCatalog.length ? ` — ${onlyCatalog.join(", ")}` : ""}`,
    `  Somente nas configurações antigas: ${onlyLegacy.length}${onlyLegacy.length ? ` — ${onlyLegacy.join(", ")}` : ""}`,
    `  Mesmo ID com conteúdo divergente: ${divergent.length}${divergent.length ? ` — ${divergent.join(", ")}` : ""}`,
  ];
}

/**
 * Read-only audit. Layout references are validated against the institutional
 * catalog, never against each collaborator's obsolete personal catalog copy.
 */
export async function runInstitutionalCatalogAudit(): Promise<string> {
  const { auth, db } = requireFirebase();
  const actor = auth.currentUser;
  if (!actor || !actor.emailVerified) throw new Error("Entre com uma conta empresarial verificada.");
  const actorSnapshot = await getDoc(doc(db, "users", actor.uid));
  const actorData = actorSnapshot.exists() ? actorSnapshot.data() : null;
  if (actorData?.status !== "approved" || actorData.role !== "admin") {
    throw new Error("A auditoria completa do catálogo é exclusiva de administradores aprovados.");
  }

  const [catalog, usersSnapshot] = await Promise.all([
    loadSharedTaskCatalog(),
    getDocs(collection(db, "users")),
  ]);
  if (!catalog) throw new Error("O catálogo institucional ainda não foi inicializado. A auditoria depende dele.");

  const catalogTasks = catalog.tarefas.tarefas as CatalogItem[];
  const catalogProfiles = catalog.perfis.perfis as CatalogItem[];
  const catalogEmails = catalog.email.emails as CatalogItem[];
  const taskIds = new Set(catalogTasks.map(item => item.id));
  const profileIds = new Set(catalogProfiles.map(item => item.id));
  const emailIds = new Set(catalogEmails.map(item => item.id));

  const legacyTasks: CatalogItem[] = [];
  const legacyProfiles: CatalogItem[] = [];
  const legacyEmails: CatalogItem[] = [];
  const incompleteUsers: string[] = [];
  const invalidLegacy: string[] = [];
  const invalidLayouts: string[] = [];
  const validLayoutProfileRefs = new Set<string>();
  const validLayoutTaskRefs = new Set<string>();
  const missingLayoutRefs: string[] = [];
  let completeUsers = 0;
  let layoutDocuments = 0;
  let layoutProfileReferences = 0;
  let layoutTaskReferences = 0;

  for (const userDoc of usersSnapshot.docs) {
    const uid = userDoc.id;
    const [tasksDoc, profilesDoc, emailsDoc, layoutDoc] = await Promise.all([
      getDoc(doc(db, "users", uid, "configuration", "tarefas")),
      getDoc(doc(db, "users", uid, "configuration", "perfis")),
      getDoc(doc(db, "users", uid, "configuration", "email")),
      getDoc(doc(db, "users", uid, "configuration", "layout")),
    ]);

    if (!tasksDoc.exists() || !profilesDoc.exists() || !emailsDoc.exists()) {
      incompleteUsers.push(uid);
    } else {
      try {
        const tasks = validateTarefas(tasksDoc.data());
        const profiles = validatePerfis(profilesDoc.data());
        const emails = validateEmails(emailsDoc.data());
        completeUsers += 1;
        legacyTasks.push(...tasks.tarefas as CatalogItem[]);
        legacyProfiles.push(...profiles.perfis as CatalogItem[]);
        legacyEmails.push(...emails.emails as CatalogItem[]);

        // These checks describe the integrity of the legacy copies only.
        const legacyTaskIds = new Set(tasks.tarefas.map(item => item.id));
        const legacyProfileIds = new Set(profiles.perfis.map(item => item.id));
        const legacyEmailIds = new Set(emails.emails.map(item => item.id));
        for (const profile of profiles.perfis) for (const id of profile.tarefas) {
          if (!legacyTaskIds.has(id)) invalidLegacy.push(`${uid}: cópia antiga do perfil ${profile.id} aponta para tarefa ausente ${id}`);
        }
        for (const task of tasks.tarefas) for (const id of task.emailsVinculados ?? []) {
          if (!legacyEmailIds.has(id) && id !== `${task.id}_EMAIL`) invalidLegacy.push(`${uid}: cópia antiga da tarefa ${task.id} aponta para e-mail ausente ${id}`);
        }
        for (const email of emails.emails) for (const id of email.perfisVinculados ?? []) {
          if (!legacyProfileIds.has(id)) invalidLegacy.push(`${uid}: cópia antiga do e-mail ${email.id} aponta para perfil ausente ${id}`);
        }
      } catch (error) {
        invalidLegacy.push(`${uid}: configuração antiga inválida (${error instanceof Error ? error.message : "erro de validação"})`);
      }
    }

    if (!layoutDoc.exists()) {
      missingLayoutRefs.push(`${uid}: documento de layout não encontrado`);
      continue;
    }
    layoutDocuments += 1;
    const layout = layoutDoc.data();
    const profileOrder = Array.isArray(layout.ordemPerfis) ? layout.ordemPerfis : [];
    const taskOrders = layout.ordemTarefas && typeof layout.ordemTarefas === "object" ? layout.ordemTarefas as Record<string, unknown> : {};

    for (const rawId of profileOrder) {
      if (typeof rawId !== "string") {
        invalidLayouts.push(`${uid}: ordemPerfis contém identificador inválido`);
        continue;
      }
      layoutProfileReferences += 1;
      if (profileIds.has(rawId)) validLayoutProfileRefs.add(rawId);
      else invalidLayouts.push(`${uid}: layout referencia perfil inexistente no catálogo institucional ${rawId}`);
    }
    for (const [profileId, order] of Object.entries(taskOrders)) {
      if (profileId !== "GERAL" && !profileIds.has(profileId)) {
        invalidLayouts.push(`${uid}: ordemTarefas usa perfil inexistente no catálogo institucional ${profileId}`);
      }
      if (!Array.isArray(order)) {
        invalidLayouts.push(`${uid}: ordemTarefas de ${profileId} não é uma lista`);
        continue;
      }
      for (const rawId of order) {
        if (typeof rawId !== "string") {
          invalidLayouts.push(`${uid}: ordemTarefas de ${profileId} contém identificador inválido`);
          continue;
        }
        layoutTaskReferences += 1;
        if (taskIds.has(rawId)) validLayoutTaskRefs.add(rawId);
        else invalidLayouts.push(`${uid}: layout referencia tarefa inexistente no catálogo institucional ${rawId}`);
      }
    }
  }

  const duplicates = (items: CatalogItem[]) => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const item of items) {
      if (seen.has(item.id)) repeated.add(item.id);
      seen.add(item.id);
    }
    return [...repeated];
  };
  const duplicateIds = [
    ...duplicates(legacyTasks).map(id => `Tarefa: ${id}`),
    ...duplicates(legacyProfiles).map(id => `Perfil: ${id}`),
    ...duplicates(legacyEmails).map(id => `E-mail: ${id}`),
  ];

  return [
    "SEGUNDA AUDITORIA — CATÁLOGO INSTITUCIONAL E LAYOUTS PESSOAIS",
    "MODO SOMENTE LEITURA: nenhum documento foi criado, alterado ou excluído.",
    `Executada em: ${new Date().toLocaleString("pt-BR")}`,
    `Revisão do catálogo institucional: ${catalog.revision}`,
    "",
    "1. INVENTÁRIO DAS CONFIGURAÇÕES ANTIGAS (apenas para comparação)",
    `Colaboradores/documentos encontrados: ${usersSnapshot.size}`,
    `Configurações antigas completas e válidas: ${completeUsers}`,
    `Colaboradores sem configuração antiga completa: ${incompleteUsers.length}${incompleteUsers.length ? ` — ${incompleteUsers.join(", ")}` : ""}`,
    ...summarize("TAREFAS", catalogTasks, legacyTasks),
    ...summarize("PERFIS", catalogProfiles, legacyProfiles),
    ...summarize("E-MAILS", catalogEmails, legacyEmails),
    `IDs repetidos nas cópias antigas: ${duplicateIds.length}${duplicateIds.length ? ` — ${duplicateIds.join("; ")}` : ""}`,
    "",
    "2. VALIDAÇÃO DOS LAYOUTS PESSOAIS CONTRA O CATÁLOGO INSTITUCIONAL",
    `Documentos de layout encontrados: ${layoutDocuments}`,
    `Referências de perfil verificadas: ${layoutProfileReferences}`,
    `Referências de perfil válidas no catálogo: ${validLayoutProfileRefs.size} IDs distintos (${[...validLayoutProfileRefs].sort().join(", ") || "nenhum"})`,
    `Referências de tarefa verificadas: ${layoutTaskReferences}`,
    `Referências de tarefa válidas no catálogo: ${validLayoutTaskRefs.size} IDs distintos (${[...validLayoutTaskRefs].sort().join(", ") || "nenhum"})`,
    `Referências inválidas nos layouts: ${invalidLayouts.length}`,
    ...invalidLayouts.map((item, index) => `${index + 1}. ${item}`),
    ...missingLayoutRefs.map(item => `Atenção: ${item}`),
    "",
    "3. INTEGRIDADE DAS CÓPIAS ANTIGAS (não determina a validade dos layouts)",
    `Inconsistências internas nas configurações antigas: ${invalidLegacy.length}`,
    ...invalidLegacy.map((item, index) => `${index + 1}. ${item}`),
    "",
    "IMPORTANTE: layouts foram validados diretamente contra os IDs do catálogo institucional. A ausência de tarefas/perfis nas cópias antigas não torna uma referência do layout inválida.",
    "Nenhuma migração, gravação ou exclusão foi executada. Os layouts permanecem individuais e as configurações antigas foram apenas lidas.",
  ].join("\n");
}
