import { useState } from "react";
import AttachmentPanel from "./AttachmentPanel";

type Roteiro = {
  linhas: number;
  colunas: number;
  largurasColunas: number[];
  celulas: Record<string, { valor?: string; formatacao?: any }>;
  mesclas: Array<{ inicio: string; fim: string }>;
  filtro: { linhaInicial: number; linhaFinal: number } | null;
};

type Props = {
  initial: Roteiro;
  onCancel: () => void;
  onSave: (value: Roteiro) => void;
  onReset?: () => void;
  presentation?: "popup" | "side";
  sidePosition?: "esquerda" | "direita";
  taskId?: string;
  canUploadAttachments?: boolean;
};

function normalizeMultilineText(value: unknown) {
  return String(value ?? "").replace(/\r\n?/g, "\n");
}

function columnNumber(letters: string) {
  return letters.split("").reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
}

function extractText(r: Roteiro) {
  const cells = r?.celulas ?? {};
  const entries = Object.entries(cells).flatMap(([key, cell]) => {
    const match = key.match(/^([A-Z]+)(\\d+)$/);
    if (!match) return [];
    const value = typeof cell === "string" ? cell : (cell?.valor ?? "");
    return [{ row: Number(match[2]), column: columnNumber(match[1]), value: String(value) }];
  });
  if (!entries.length) return "";
  const minRow = Math.min(...entries.map((entry) => entry.row));
  const maxRow = Math.max(...entries.map((entry) => entry.row));
  const minColumn = Math.min(...entries.map((entry) => entry.column));
  const maxColumn = Math.max(...entries.map((entry) => entry.column));
  const values = new Map(entries.map((entry) => [`${entry.row}:${entry.column}`, entry.value]));
  return Array.from({ length: maxRow - minRow + 1 }, (_, rowOffset) =>
    Array.from({ length: maxColumn - minColumn + 1 }, (_, columnOffset) =>
      values.get(`${minRow + rowOffset}:${minColumn + columnOffset}`) ?? ""
    ).join("\\t")
  ).join("\\n");
}

export default function RoteiroEditor({
  initial,
  onCancel,
  onSave,
  onReset,
  presentation = "popup",
  sidePosition = "direita",
  taskId,
  canUploadAttachments = false
}: Props) {
  const [text, setText] = useState(() => normalizeMultilineText(extractText(initial)));

  function save() {
    onSave({
      linhas: Math.max(1, normalizeMultilineText(text).split("\n").length),
      colunas: 1,
      largurasColunas: [900],
      celulas: { A1: { valor: normalizeMultilineText(text) } },
      mesclas: [],
      filtro: null
    });
  }

  return (
    <div className={`roteiro-overlay ${presentation === "side" ? `roteiro-side ${sidePosition}` : ""}`}>
      <div className="roteiro-window advanced roteiro-text-window">
        <header>
          <div><strong>ROTEIRO</strong></div>
          <button onClick={onCancel}>✕</button>
        </header>

        <div className="roteiro-text-area-wrap">
          <textarea
            className="roteiro-text-editor"
            value={text}
            onChange={(event) => setText(normalizeMultilineText(event.target.value))}
            spellCheck={false}
          />
        </div>

        {taskId && <AttachmentPanel targetType="task-roteiro" targetId={taskId} canUpload={canUploadAttachments} />}

        <div className="config-actions">
          <button onClick={onCancel}>CANCELAR</button>
          {onReset && <button onClick={onReset}>REDEFINIR PARA PADRÃO</button>}
          <button className="primary" onClick={save}>SALVAR ROTEIRO</button>
        </div>
      </div>
    </div>
  );
}
