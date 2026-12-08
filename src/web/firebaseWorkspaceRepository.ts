import type { Configuracao, LoadedData } from "./dataRepository";
import { defaultConfiguration, normalizeConfiguration } from "./dataRepository";
import { FirebasePersonalDataService } from "./firebasePersonalDataService";
import { FirebaseOperationalService } from "./firebaseOperationalService";
import { loadSharedTaskCatalog, saveSharedTaskCatalog, updateSharedTaskCatalog } from "./firebaseSharedTaskCatalogService";
import { requireFirebase } from "./firebaseClient";
import { collection, deleteField, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";

type LayoutOrders = Configuracao["layout"]["ordemTarefas"];

function assertLayoutOrders(
  stage: string,
  expected: LayoutOrders,
  received: LayoutOrders | undefined,
): void {
  for (const [profileId, requestedOrder] of Object.entries(expected ?? {})) {
    const actualOrder = received?.[profileId] ?? [];
    if (requestedOrder.length !== actualOrder.length ||
        requestedOrder.some((taskId, index) => taskId !== actualOrder[index])) {
      throw new Error(
        `A ORDEM DAS TAREFAS FOI ALTERADA NA ETAPA "${stage}" PARA O PERFIL ${profileId}. ` +
        `ENVIADA: [${requestedOrder.join(", ")}]. RECEBIDA: [${actualOrder.join(", ")}].`,
      );
    }
  }
}

/**
 * Shared task/profile/email catalog + private layout and operational state.
 * Existing personal configurations remain the fallback until a manager
 * explicitly initializes the shared catalog.
 */
export class FirebaseWorkspaceRepository {
  constructor(
    private readonly personal = new FirebasePersonalDataService(),
    private readonly operational = new FirebaseOperationalService(),
  ) {}

  async load(confirmLayoutFromServer = false, expectedLayout?: Configuracao["layout"]): Promise<LoadedData> {
    // O catálogo institucional é consultado antes da configuração pessoal.
    // Quando existe, somente o layout individual é lido do espaço do usuário.
    const sharedCatalog = await loadSharedTaskCatalog();
    const loadedConfiguration = sharedCatalog
      ? null
      : await this.personal.loadConfiguration(confirmLayoutFromServer);
    const personalLayout = sharedCatalog
      ? await this.personal.loadLayout(confirmLayoutFromServer)
      : null;
    const sourceConfiguration = loadedConfiguration ?? {
      ...defaultConfiguration(),
      ...(personalLayout ? { layout: personalLayout } : {}),
    };

    const configuracao: Configuracao = sharedCatalog
      ? normalizeConfiguration({
          tarefas: sharedCatalog.tarefas,
          perfis: sharedCatalog.perfis,
          email: sharedCatalog.email,
          layout: sourceConfiguration.layout,
        })
      : normalizeConfiguration(sourceConfiguration);

    if (expectedLayout) {
      assertLayoutOrders(
        sharedCatalog ? "MESCLAGEM COM O CATÁLOGO INSTITUCIONAL" : "NORMALIZAÇÃO DA CONFIGURAÇÃO PESSOAL",
        expectedLayout.ordemTarefas,
        configuracao.layout.ordemTarefas,
      );
    }

    if (sharedCatalog && !personalLayout) {
      // Novos colaboradores recebem somente seu layout pessoal inicial.
      // Tarefas, perfis e e-mails continuam exclusivamente no catálogo institucional.
      await this.personal.initializeLayoutIfMissing(configuracao.layout);
    } else if (!sharedCatalog && !loadedConfiguration) {
      // Compatibilidade temporária para ambientes que ainda não possuem catálogo.
      await this.personal.saveConfiguration(normalizeConfiguration(sourceConfiguration));
    }

    // Personal task text overrides are private to the signed-in collaborator.
    // They are layered over the latest institutional template at read time.
    const { auth, db } = requireFirebase();
    const user = auth.currentUser;
    if (!user) throw new Error("FAÇA LOGIN PARA CARREGAR SUAS PERSONALIZAÇÕES.");
    const customizationSnapshot = await getDocs(collection(db, "users", user.uid, "taskCustomizations"));
    const overrides = new Map(customizationSnapshot.docs.map(item => [item.id, item.data()]));
    // Uma personalização só vale para a revisão institucional em que foi salva.
    // Toda publicação da Supervisão invalida automaticamente os textos antigos.
    const catalogRevision = sharedCatalog?.revision ?? 0;
    configuracao.tarefas.tarefas = configuracao.tarefas.tarefas.map(task => {
      const override = overrides.get(task.id);
      if (!override || override.catalogRevision !== catalogRevision) return task;
      return {
        ...task,
        ...(typeof override.criacao === "string" ? { criacao: override.criacao } : {}),
        ...(override.roteiro && typeof override.roteiro === "object" ? { roteiro: override.roteiro } : {}),
      };
    });

    const estado = await this.operational.loadCurrentState();

    return {
      configuracao,
      calendario: { schemaVersion: 1, datas: [] },
      estado,
    };
  }

  async saveLayout(layout: Configuracao["layout"]): Promise<void> {
    // Layout is always private to the authenticated user; it must not pass through shared-catalog authorization.
    await this.personal.saveLayout(layout);
  }

  async saveConfiguration(configuracao: Configuracao): Promise<void> {
    const normalized = normalizeConfiguration(configuracao);
    const sharedCatalog = await loadSharedTaskCatalog();

    // Before the organization initializes its shared catalog, preserve the
    // existing personal configuration as a safe fallback.
    if (!sharedCatalog) {
      await this.personal.saveConfiguration(normalized);
      return;
    }

    const { auth, db } = requireFirebase();
    const user = auth.currentUser;
    if (!user) throw new Error("FAÇA LOGIN PARA SALVAR A CONFIGURAÇÃO.");
    const userSnapshot = await getDoc(doc(db, "users", user.uid));
    const userData = userSnapshot.exists() ? userSnapshot.data() : null;
    const isManager = userData?.status === "approved" &&
      (userData.role === "admin" || userData.isSupervisor === true);

    // Both sides are validated into the same domain shapes before comparison.
    const catalogChanged =
      JSON.stringify(normalized.tarefas) !== JSON.stringify(sharedCatalog.tarefas) ||
      JSON.stringify(normalized.perfis) !== JSON.stringify(sharedCatalog.perfis) ||
      JSON.stringify(normalized.email) !== JSON.stringify(sharedCatalog.email);

    if (catalogChanged && !isManager) {
      throw new Error("SOMENTE SUPERVISORES E ADMINISTRADORES PODEM ALTERAR TAREFAS, PERFIS E E-MAILS COMPARTILHADOS.");
    }

    // Managers publish catalog changes for future expedientes. Every user,
    // including managers, keeps an independent layout.
    if (catalogChanged) await updateSharedTaskCatalog(normalized);
    await this.personal.saveLayout(normalized.layout);
  }

  async saveTaskContent(input: { id: string; criacao?: string; roteiro?: unknown }): Promise<void> {
    const { auth, db } = requireFirebase();
    const user = auth.currentUser;
    if (!user) throw new Error("FAÇA LOGIN PARA SALVAR O CONTEÚDO DA TAREFA.");
    const userSnapshot = await getDoc(doc(db, "users", user.uid));
    const userData = userSnapshot.exists() ? userSnapshot.data() : null;
    const isManager = userData?.status === "approved" &&
      (userData.role === "admin" || userData.isSupervisor === true);

    if (isManager) {
      const loaded = await this.load();
      const sharedCatalog = await loadSharedTaskCatalog();
      if (!sharedCatalog) throw new Error("O CATÁLOGO INSTITUCIONAL AINDA NÃO FOI INICIALIZADO.");
      // Start from the institutional source, never from the merged personal view.
      const config = normalizeConfiguration({
        tarefas: JSON.parse(JSON.stringify(sharedCatalog.tarefas)),
        perfis: JSON.parse(JSON.stringify(sharedCatalog.perfis)),
        email: JSON.parse(JSON.stringify(sharedCatalog.email)),
        layout: loaded.configuracao.layout,
      });
      const task = config.tarefas.tarefas.find(item => item.id === input.id);
      if (!task) throw new Error("TAREFA NÃO ENCONTRADA.");
      if (Object.prototype.hasOwnProperty.call(input, "criacao")) task.criacao = String(input.criacao ?? "");
      if (Object.prototype.hasOwnProperty.call(input, "roteiro")) task.roteiro = JSON.parse(JSON.stringify(input.roteiro));
      await this.saveConfiguration(config);
      return;
    }

    const sharedCatalog = await loadSharedTaskCatalog();
    const ref = doc(db, "users", user.uid, "taskCustomizations", input.id);
    const payload: Record<string, unknown> = { taskId: input.id, catalogRevision: sharedCatalog?.revision ?? 0, updatedAt: serverTimestamp() };
    if (Object.prototype.hasOwnProperty.call(input, "criacao")) payload.criacao = String(input.criacao ?? "");
    if (Object.prototype.hasOwnProperty.call(input, "roteiro")) payload.roteiro = JSON.parse(JSON.stringify(input.roteiro));
    await setDoc(ref, payload, { merge: true });
  }

  async resetTaskContent(input: { id: string; field: "criacao" | "roteiro" }): Promise<void> {
    const { auth, db } = requireFirebase();
    const user = auth.currentUser;
    if (!user) throw new Error("FAÇA LOGIN PARA REDEFINIR O CONTEÚDO DA TAREFA.");
    const ref = doc(db, "users", user.uid, "taskCustomizations", input.id);
    const snapshot = await getDoc(ref);
    if (!snapshot.exists() || !Object.prototype.hasOwnProperty.call(snapshot.data(), input.field)) return;
    await updateDoc(ref, { [input.field]: deleteField(), updatedAt: serverTimestamp() });
  }


  async loadCurrentState() {
    return this.operational.loadCurrentState();
  }

  async saveCurrentState(estado: LoadedData["estado"]): Promise<void> {
    await this.operational.saveCurrentState(estado);
  }
}
