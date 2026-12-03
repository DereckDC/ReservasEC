/**
 * Asigna contraseñas a las cuentas del negocio demo (o a los correos que indiques).
 * Las contraseñas solo se muestran en TU terminal; no se guardan en ningún archivo.
 *
 * Uso:
 *   npm run demo:password                       → genera una contraseña segura por cada cuenta demo
 *   npm run demo:password -- --manual           → te pide una contraseña (la misma para todas)
 *   npm run demo:password -- correo@x.com ...   → solo esas cuentas (combinable con --manual)
 *
 * Requiere SUPABASE_SERVICE_ROLE_KEY en .env
 */
import { randomInt } from 'node:crypto';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';
import { env } from '../server/env.js';

const DEFAULT_EMAILS = ['admin@barberiademo.ec', 'carlos@barberiademo.ec', 'andrea@barberiademo.ec'];

function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding as BufferEncoding);
      callback();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

/** Contraseña aleatoria de 14 caracteres sin caracteres ambiguos (0/O, 1/l/I). */
function generatePassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '#$%&*+-=?@'];
  const all = sets.join('');
  const chars = sets.map((s) => s[randomInt(s.length)]);
  while (chars.length < 14) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function main() {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    console.error('Falta VITE_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const manual = args.includes('--manual');
  const emailArgs = args.filter((a) => !a.startsWith('--'));
  const emails = emailArgs.length ? emailArgs : DEFAULT_EMAILS;
  const admin = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, { auth: { persistSession: false } });

  let manualPassword = '';
  if (manual) {
    manualPassword = await askHidden('Nueva contraseña (mín. 8 caracteres): ');
    const confirm = await askHidden('Repite la contraseña: ');
    if (manualPassword.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    if (manualPassword !== confirm) throw new Error('Las contraseñas no coinciden.');
  }

  const { data: profiles, error } = await admin.from('profiles').select('id, email, full_name, role').in('email', emails);
  if (error) throw error;

  const results: { correo: string; rol: string; contraseña: string }[] = [];
  for (const email of emails) {
    const profile = profiles?.find((p) => p.email.toLowerCase() === email.toLowerCase());
    if (!profile) {
      console.warn(`✗ ${email}: no existe`);
      continue;
    }
    const password = manual ? manualPassword : generatePassword();
    const { error: updateError } = await admin.auth.admin.updateUserById(profile.id, { password, email_confirm: true });
    if (updateError) {
      console.warn(`✗ ${email}: ${updateError.message}`);
      continue;
    }
    results.push({ correo: email, rol: profile.role, contraseña: manual ? '(la que escribiste)' : password });
  }

  if (results.length) {
    console.log('\nContraseñas asignadas (cópialas ahora; no se guardan en ningún lado):');
    console.table(results);
    console.log('Inicia sesión en http://localhost:3000 con el botón "Ingresar".');
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
