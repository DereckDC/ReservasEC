/**
 * Avisos y confirmaciones propios: reemplazan alert() y confirm(), que bloquean la página
 * y algunos navegadores ocultan. Los dibuja <DialogHost /> (montado una vez en App).
 */
export type NoticeTone = 'success' | 'error' | 'info';

export interface NoticeItem {
  id: number;
  text: string;
  tone: NoticeTone;
}

export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

export interface DialogState {
  notices: NoticeItem[];
  confirm: (ConfirmRequest & { resolve: (ok: boolean) => void }) | null;
}

let state: DialogState = { notices: [], confirm: null };
let nextId = 1;
const listeners = new Set<() => void>();
const update = (next: Partial<DialogState>) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};

export const getDialogState = () => state;
export const subscribeDialogs = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const dismissNotice = (id: number) => update({ notices: state.notices.filter((n) => n.id !== id) });

/** Aviso breve. Los errores duran más, para que dé tiempo de leerlos. */
export function showNotice(text: string, tone: NoticeTone = 'info') {
  const id = nextId++;
  update({ notices: [...state.notices.filter((n) => n.text !== text), { id, text, tone }].slice(-2) });
  setTimeout(() => dismissNotice(id), tone === 'error' ? 12000 : 5000);
}

/** Pregunta y espera la respuesta: true si confirma. */
export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  state.confirm?.resolve(false);
  return new Promise((resolve) => update({ confirm: { ...request, resolve } }));
}

export function answerConfirm(ok: boolean) {
  const current = state.confirm;
  update({ confirm: null });
  current?.resolve(ok);
}
