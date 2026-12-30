import { useState } from "react";
import AttachmentPanel from "./AttachmentPanel";

type Props = {
  initial: string;
  onCancel: () => void;
  onSave: (value: string) => void;
  onReset?: () => void;
  presentation?: "popup" | "side";
  sidePosition?: "esquerda" | "direita";
  taskId?: string;
  canUploadAttachments?: boolean;
};

function normalizeMultilineText(value: unknown) {
  return String(value ?? "").replace(/\r\n?/g, "\n");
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
  const [text, setText] = useState(() => normalizeMultilineText(initial));

  function save() {
    onSave(normalizeMultilineText(text));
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
