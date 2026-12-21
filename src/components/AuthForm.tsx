"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/client/api";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(mode === "login" ? "/api/auth/login" : "/api/auth/register", { method: "POST", json: mode === "login" ? { email, password } : { email, name, password } });
      location.href = "/inicio";
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,_color-mix(in_srgb,var(--accent)_25%,transparent),transparent_60%)] p-4">
      <form onSubmit={submit} className="card fade-in w-full max-w-sm space-y-4 p-6 shadow-2xl">
        <div className="mb-2 flex items-center gap-2">
          <img src="/icon.svg" alt="" className="h-10 w-10" />
          <div>
            <div className="text-xl font-extrabold tracking-[0.18em]">ANALYTICS</div>
            <div className="text-xs text-muted">{mode === "login" ? "Inicia sesión" : "Crea tu cuenta"}</div>
          </div>
        </div>
        {mode === "register" && (
          <div><label className="label">Nombre</label><input required value={name} onChange={(e) => setName(e.target.value)} className="input" autoComplete="name" /></div>
        )}
        <div><label className="label">Correo</label><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="input" autoComplete="email" /></div>
        <div>
          <label className="label">Contraseña</label>
          <input required type="password" minLength={mode === "register" ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} className="input"
            autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </div>
        {err && <p className="text-sm text-down">{err}</p>}
        <button disabled={busy} className="btn-primary w-full py-3.5">{busy && <Loader2 size={16} className="animate-spin" />}{mode === "login" ? "Entrar" : "Crear cuenta"}</button>
        <p className="text-center text-sm text-muted">
          {mode === "login" ? <>¿No tienes cuenta? <Link href="/registro" className="text-accent">Regístrate</Link></> : <>¿Ya tienes cuenta? <Link href="/login" className="text-accent">Inicia sesión</Link></>}
        </p>
        <p className="text-center text-[11px] text-muted">El trading de derivados implica riesgo de pérdida. Ninguna señal garantiza ganancias.</p>
      </form>
    </div>
  );
}
