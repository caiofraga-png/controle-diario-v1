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
  return {
    lines: [
      `${label}: catálogo institucional ${catalog.size} | configurações antigas (IDs únicos) ${legacy.size}`,
      `  Somente no catálogo: ${onlyCatalog.length}${onlyCatalog.length ? ` — ${onlyCatalog.join(", ")}` : ""}`,
      `  Somente nas configurações antigas: ${onlyLegacy.length}${onlyLegacy.length ? ` — ${onlyLegacy.join(", ")}` : ""}`,
      `  Mesmo ID com conteúdo divergente: ${divergent.length}${divergent.length ? ` — ${divergent.join(", ")}` : ""}`,
    ],
    catalog,
    legacy,
  };
}

/** Read-only comparison of the institutional catalog against every user's legacy configuration. */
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
  if (!catalog) throw new Error("O catálogo institucional ainda não foi inicializado. A auditoria comparativa depende dele.");

  const legacyTasks: CatalogItem[] = [];
  const legacyProfiles: CatalogItem[] = [];
  const legacyEmails: CatalogItem[] = [];
  const missing: string[] = [];
  const invalid: string[] = [];
  let completeUsers = 0;
  let layoutDocuments = 0;

  for (const userDoc of usersSnapshot.docs) {
    const uid = userDoc.id;
    const [tasksDoc, profilesDoc, emailsDoc, layoutDoc] = await Promise.all([
      getDoc(doc(db, "users", uid, "configuration", "tarefas")),
      getDoc(doc(db, "users", uid, "configuration", "perfis")),
      getDoc(doc(db, "users", uid, "configuration", "email")),
      getDoc(doc(db, "users", uid, "configuration", "layout")),
    ]);
    if (layoutDoc.exists()) layoutDocuments += 1;
    if (!tasksDoc.exists() && !profilesDoc.exists() && !emailsDoc.exists()) {
      missing.push(uid);
      continue;
    }
    if (!tasksDoc.exists() || !profilesDoc.exists() || !emailsDoc.exists()) {
      missing.push(uid);
      continue;
    }
    try {
      const tasks = validateTarefas(tasksDoc.data());
      const profiles = validatePerfis(profilesDoc.data());
      const emails = validateEmails(emailsDoc.data());
      completeUsers += 1;
      legacyTasks.push(...tasks.tarefas as CatalogItem[]);
      legacyProfiles.push(...profiles.perfis as CatalogItem[]);
      legacyEmails.push(...emails.emails as CatalogItem[]);

      const taskIds = new Set(tasks.tarefas.map(item => item.id));
      const profileIds = new Set(profiles.perfis.map(item => item.id));
      const emailIds = new Set(emails.emails.map(item => item.id));
      for (const profile of profiles.perfis) for (const id of profile.tarefas) {
        if (!taskIds.has(id)) invalid.push(`${uid}: perfil ${profile.id} aponta para tarefa ausente ${id}`);
      }
      for (const task of tasks.tarefas) for (const id of task.emailsVinculados ?? []) {
        if (!emailIds.has(id) && id !== `${task.id}_EMAIL`) invalid.push(`${uid}: tarefa ${task.id} aponta para e-mail ausente ${id}`);
      }
      for (const email of emails.emails) for (const id of email.perfisVinculados ?? []) {
        if (!profileIds.has(id)) invalid.push(`${uid}: e-mail ${email.id} aponta para perfil ausente ${id}`);
      }
      if (layoutDoc.exists()) {
        const layout = layoutDoc.data();
        for (const id of (Array.isArray(layout.ordemPerfis) ? layout.ordemPerfis : [])) {
          if (!profileIds.has(id)) invalid.push(`${uid}: layout referencia perfil ausente ${id}`);
        }
        for (const [profileId, order] of Object.entries(layout.ordemTarefas ?? {})) {
          if (profileId !== "GERAL" && !profileIds.has(profileId)) invalid.push(`${uid}: layout referencia perfil ausente ${profileId}`);
          if (Array.isArray(order)) for (const id of order) if (!taskIds.has(id)) invalid.push(`${uid}: layout referencia tarefa ausente ${id}`);
        }
      }
    } catch (error) {
      invalid.push(`${uid}: configuração antiga inválida (${error instanceof Error ? error.message : "erro de validação"})`);
    }
  }

  const tasks = summarize("TAREFAS", catalog.tarefas.tarefas as CatalogItem[], legacyTasks);
  const profiles = summarize("PERFIS", catalog.perfis.perfis as CatalogItem[], legacyProfiles);
  const emails = summarize("E-MAILS", catalog.email.emails as CatalogItem[], legacyEmails);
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
    "AUDITORIA COMPARATIVA DO CATÁLOGO INSTITUCIONAL",
    "MODO SOMENTE LEITURA: nenhum documento foi criado, alterado ou excluído.",
    `Executada em: ${new Date().toLocaleString("pt-BR")}`,
    "",
    `Colaboradores/documentos de usuário encontrados: ${usersSnapshot.size}`,
    `Configurações antigas completas: ${completeUsers}`,
    `Colaboradores sem configuração antiga completa: ${missing.length}${missing.length ? ` — ${missing.join(", ")}` : ""}`,
    `Layouts pessoais encontrados: ${layoutDocuments}`,
    "",
    ...tasks.lines, ...profiles.lines, ...emails.lines,
    "",
    `IDs repetidos entre configurações antigas: ${duplicateIds.length}${duplicateIds.length ? ` — ${duplicateIds.join("; ")}` : ""}`,
    `Vínculos inconsistentes encontrados: ${invalid.length}`,
    ...invalid.map((item, index) => `${index + 1}. ${item}`),
    "",
    "IMPORTANTE: os resultados são um inventário para revisão. Nenhuma migração ou exclusão foi executada.",
    "A comparação considera o conteúdo dos registros ignorando apenas metadados de atualização/criação. Layouts permanecem individuais.",
  ].join("\n");
}
