import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, X } from 'lucide-react';
import { db } from '../lib/db';
import { Profile } from '../types';

/** Modal del súper administrador para asignar la contraseña de un usuario. */
export default function SetPasswordModal({ user, onClose }: { user: Profile; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const valid = password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return setStatus({ ok: false, text: 'Mínimo 8 caracteres, combinando letras y números.' });
    if (password !== confirm) return setStatus({ ok: false, text: 'Las contraseñas no coinciden.' });
    try {
      setSaving(true);
      setStatus(null);
      await db.setUserPassword(user.id, password);
      setPassword('');
      setConfirm('');
      setStatus({ ok: true, text: `Contraseña asignada. ${user.email} ya puede iniciar sesión.` });
    } catch (err: any) {
      setStatus({ ok: false, text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full text-sm bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 pr-10 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="set-password-title">
      <form onSubmit={submit} className="bg-[#16191f] border border-[#2d333b] rounded-2xl w-full max-w-sm p-5 space-y-4 text-[#e2e8f0]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="set-password-title" className="font-display italic font-bold text-lg text-[#c5a059] flex items-center gap-2">
              <KeyRound className="w-4 h-4" /> Asignar contraseña
            </h3>
            <p className="text-micro text-[#e2e8f0]/70 mt-0.5">{user.full_name} · {user.email}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-[#e2e8f0]/70 hover:text-[#e2e8f0]" aria-label="Cerrar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="relative">
          <input
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Nueva contraseña"
            autoComplete="new-password"
            className={inputClass}
            aria-label="Nueva contraseña"
          />
          <button type="button" onClick={() => setShow(!show)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#e2e8f0]/70" aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <input
          type={show ? 'text' : 'password'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Repite la contraseña"
          autoComplete="new-password"
          className={inputClass}
          aria-label="Repite la contraseña"
        />
        <p className="text-micro text-[#e2e8f0]/70">Mínimo 8 caracteres, con letras y números. Compártela con el usuario por un canal seguro.</p>

        {status && <p className={`text-xs ${status.ok ? 'text-emerald-300' : 'text-red-300'}`} role="status">{status.text}</p>}

        <button type="submit" disabled={saving} className="w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg flex items-center justify-center gap-2">
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          {saving ? 'Guardando…' : 'Guardar contraseña'}
        </button>
      </form>
    </div>
  );
}
