import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Campo para contraseñas y claves, con botón para mostrarla u ocultarla. */
export default function PasswordInput({ className = '', ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false);
  const label = visible ? 'Ocultar contraseña' : 'Mostrar contraseña';
  return (
    <div className="relative">
      <input {...props} type={visible ? 'text' : 'password'} className={`${className} !pr-11`} />
      <button
        type="button"
        onClick={() => setVisible(!visible)}
        aria-label={label}
        title={label}
        className="absolute inset-y-0 right-0 px-3 flex items-center text-[#e2e8f0]/70 hover:text-white cursor-pointer"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}
