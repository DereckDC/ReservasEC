import React, { useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { supabase } from '../lib/db';

const MIN_LENGTH = 8;

interface ResetPasswordProps {
  /** Token de un solo uso del correo (null si el enlace está incompleto o ya se usó). */
  token: string | null;
  onDone: () => void;
  onRequestNew: () => void;
}

/** Pantalla para crear una contraseña nueva desde el enlace del correo. */
export default function ResetPassword({ token, onDone, onRequestNew }: ResetPasswordProps) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // El token sirve una sola vez: si la contraseña se rechaza después de validarlo, no se vuelve a validar
  const [verified, setVerified] = useState(false);
  const [invalid, setInvalid] = useState(!token);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !token) return;
    if (password.length < MIN_LENGTH) return setError(`Usa al menos ${MIN_LENGTH} caracteres.`);
    if (password !== repeat) return setError('Las contraseñas no coinciden.');
    setBusy(true);
    setError(null);
    try {
      if (!verified) {
        const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: token, type: 'recovery' });
        if (verifyError) {
          if (/fetch|network/i.test(verifyError.message)) setError('No hay conexión. Intenta de nuevo.');
          else setInvalid(true);
          return;
        }
        setVerified(true);
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        const code = updateError.code || '';
        setError(
          code === 'same_password'
            ? 'Esa ya es tu contraseña actual. Escribe una distinta.'
            : code === 'weak_password'
              ? 'Esa contraseña es fácil de adivinar. Usa una más larga o menos común.'
              : 'No pudimos guardar la contraseña. Intenta de nuevo.',
        );
        return;
      }
      // Cierra las demás sesiones abiertas: quien tuviera la contraseña anterior queda fuera
      await supabase.auth.signOut({ scope: 'others' }).catch(() => undefined);
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full bg-[#0f1115] border border-[#2d333b] rounded-lg p-3 text-sm text-[#e2e8f0] focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

  return (
    <div className="max-w-md mx-auto px-4 py-14" id="reset-password-view">
      <div className="bg-[#16191f] border border-[#2d333b] rounded-2xl shadow-2xl p-6 sm:p-8 text-[#e2e8f0]">
        {invalid ? (
          <div className="space-y-4">
            <h1 className="font-display font-bold text-2xl text-[#c5a059]">El enlace ya no sirve</h1>
            <p className="text-sm text-[#e2e8f0]/80 leading-relaxed">Cada enlace se usa una sola vez y vence en una hora. Pide uno nuevo para continuar.</p>
            <button onClick={onRequestNew} className="w-full bg-[#c5a059] hover:bg-[#d4b36f] text-[#0f1115] font-bold text-sm py-3 rounded-lg cursor-pointer">
              Pedir otro enlace
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <h1 className="font-display font-bold text-2xl text-[#c5a059]">Crea tu contraseña nueva</h1>
            {error && <p role="alert" className="text-sm text-red-200 bg-red-500/10 border border-red-500/40 rounded-lg p-3">{error}</p>}
            <div>
              <label htmlFor="new-password" className="block text-sm font-semibold mb-1.5">Contraseña nueva</label>
              <div className="relative">
                <input
                  id="new-password"
                  type={visible ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-describedby="new-password-hint"
                  className={`${inputClass} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setVisible(!visible)}
                  aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute inset-y-0 right-0 px-3.5 text-[#e2e8f0]/70 hover:text-white cursor-pointer"
                >
                  {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p id="new-password-hint" className="text-xs text-[#e2e8f0]/70 mt-1.5">Mínimo {MIN_LENGTH} caracteres.</p>
            </div>
            <div>
              <label htmlFor="repeat-password" className="block text-sm font-semibold mb-1.5">Repite la contraseña</label>
              <input
                id="repeat-password"
                type={visible ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                className={inputClass}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 bg-[#c5a059] hover:bg-[#d4b36f] disabled:opacity-60 text-[#0f1115] font-bold text-sm py-3 rounded-lg cursor-pointer"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Guardar contraseña
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
