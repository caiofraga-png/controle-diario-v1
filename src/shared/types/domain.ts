export interface Tarefa {
  id: string;
  nome: string;
  link: string;
  criacao: string;
  roteiro: string;
  emailsVinculados: string[];
  ativo: boolean;
}

export interface Perfil {
  id: string;
  nome: string;
  tarefas: string[];
  ativo: boolean;
}

export interface Email {
  id: string;
  nome: string;
  titulo: string;
  corpo: string;
  ativo: boolean;
  perfisVinculados?: string[];
}

export interface CalendarioData {
  data: string;
  folga: boolean;
  feriado: boolean;
}
