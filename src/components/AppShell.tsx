"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity, Bot, CandlestickChart, FlaskConical, History, Home, LogOut, Menu, Moon, OctagonX, Settings, Sparkles, Sun, X,
} from "lucide-react";
import { AppProvider, useApp } from "@/lib/client/app";
import { RealtimeProvider, useRealtime, useRealtimeActions } from "@/lib/client/realtime";
import { api, fmtMoney } from "@/lib/client/api";
import { VoiceFab } from "./VoiceAssistant";

export const NAV = [
  { href: "/inicio", label: "Inicio", icon: Home },
  { href: "/operar", label: "Operar", icon: CandlestickChart },
  { href: "/analizador", label: "Analizador", icon: Activity },
  { href: "/estrategias", label: "Estrategias", icon: Bot },
  { href: "/backtesting", label: "Backtesting", icon: FlaskConical },
  { href: "/historial", label: "Historial", icon: History },
  { href: "/asistente", label: "Asistente IA", icon: Sparkles },
  { href: "/ajustes", label: "Ajustes", icon: Settings },
];

const MOBILE = ["/inicio", "/operar", "/analizador", "/asistente"];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <RealtimeProvider>
        <Shell>{children}</Shell>
      </RealtimeProvider>
    </AppProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [more, setMore] = useState(false);
  return (
    <div className="min-h-dvh lg:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-panel lg:flex">
        <Logo className="px-6 py-6" />
        <nav className="flex-1 space-y-1 px-3">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = path.startsWith(href);
            return (
              <Link key={href} href={href}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active ? "bg-accent text-white" : "text-muted hover:bg-panel-2 hover:text-fg"}`}>
                <Icon size={18} /> {label}
              </Link>
            );
          })}
        </nav>
        <LogoutButton />
      </aside>

      <TopBar />
      <ErrorToasts />
      <main className="mx-auto max-w-[1600px] px-3 pb-28 pt-3 sm:px-5 lg:pb-8">{children}</main>
      <VoiceFab />

      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel/95 backdrop-blur lg:hidden">
        <div className="grid grid-cols-5">
          {NAV.filter((n) => MOBILE.includes(n.href)).map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${path.startsWith(href) ? "text-accent" : "text-muted"}`}>
              <Icon size={22} /> {label.replace(" IA", "")}
            </Link>
          ))}
          <button onClick={() => setMore(true)} className="flex flex-col items-center gap-1 py-2.5 text-[11px] text-muted">
            <Menu size={22} /> Más
          </button>
        </div>
      </nav>

      {more && (
        <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMore(false)}>
          <div className="pb-safe fade-in absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line bg-panel p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <Logo />
              <button onClick={() => setMore(false)} className="rounded-full p-2 text-muted" aria-label="Cerrar"><X /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {NAV.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} onClick={() => setMore(false)}
                  className={`flex flex-col items-center gap-2 rounded-2xl border border-line p-4 text-xs ${path.startsWith(href) ? "border-accent text-accent" : "text-fg"}`}>
                  <Icon size={22} /> {label}
                </Link>
              ))}
            </div>
            <LogoutButton />
          </div>
        </div>
      )}
    </div>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <img src="/icon.svg" alt="" className="h-8 w-8" />
      <span className="text-lg font-extrabold tracking-[0.18em]">ANALYTICS</span>
    </div>
  );
}

function LogoutButton() {
  return (
    <button
      onClick={async () => {
        await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
        location.href = "/login";
      }}
      className="m-3 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted hover:text-fg">
      <LogOut size={18} /> Cerrar sesión
    </button>
  );
}

function ConnectionDot({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    open: ["bg-up", "Conectado"],
    connecting: ["bg-warn animate-pulse", "Conectando"],
    reconnecting: ["bg-warn animate-pulse", "Reconectando"],
    closed: ["bg-down", "Desconectado"],
    not_connected: ["bg-muted", "Sin cuenta Deriv"],
    expired: ["bg-down", "Autorización caducada"],
    unknown: ["bg-muted", "—"],
  };
  const [cls, label] = map[status] ?? map.unknown!;
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted" title={label}>
      <span className={`h-2 w-2 rounded-full ${cls}`} /> <span className="hidden sm:inline">{label}</span>
    </span>
  );
}

function TopBar() {
  const { me, refresh } = useApp();
  const deriv = useRealtime((s) => s.deriv);
  const balance = useRealtime((s) => s.balance);
  const currency = useRealtime((s) => s.currency);
  const accountId = useRealtime((s) => s.accountId) ?? me?.deriv.activeAccountId ?? null;
  const [switching, setSwitching] = useState(false);
  const [theme, setTheme] = useState("dark");
  useEffect(() => setTheme(document.documentElement.dataset.theme ?? "dark"), []);
  const accounts = me?.deriv.accounts ?? [];
  const active = accounts.find((a) => a.account_id === accountId);

  const switchTo = async (id: string) => {
    const target = accounts.find((a) => a.account_id === id);
    if (target?.account_type === "real" && !confirm(`Cambiar a la cuenta REAL ${id}. Las operaciones usarán dinero real. ¿Continuar?`)) return;
    setSwitching(true);
    try {
      await api("/api/deriv/select", { method: "POST", json: { accountId: id } });
      await refresh();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSwitching(false);
    }
  };

  const toggleTheme = () => {
    const t = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    localStorage.setItem("analytics-theme", t);
    setTheme(t);
  };

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] items-center gap-2 px-3 py-2.5 sm:px-5">
        <Logo className="lg:hidden [&_span]:hidden sm:[&_span]:inline" />
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <ConnectionDot status={me?.deriv.connected ? deriv : "not_connected"} />
          {accounts.length > 0 && (
            <select
              value={accountId ?? ""}
              disabled={switching}
              onChange={(e) => switchTo(e.target.value)}
              className={`rounded-xl border bg-panel-2 px-2 py-2 text-xs font-semibold outline-none ${active?.account_type === "real" ? "border-warn text-warn" : "border-line"}`}
              aria-label="Cuenta">
              {accounts.map((a) => (
                <option key={a.account_id} value={a.account_id}>
                  {a.account_type === "real" ? "REAL" : "DEMO"} · {a.account_id}
                </option>
              ))}
            </select>
          )}
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wide text-muted">Saldo</div>
            <div className="text-sm font-bold">{fmtMoney(balance ?? me?.deriv.balance ?? null, currency)}</div>
          </div>
          <button onClick={toggleTheme} className="rounded-xl border border-line p-2 text-muted hover:text-fg" aria-label="Cambiar tema">
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <EmergencyButton />
        </div>
      </div>
    </header>
  );
}

export function EmergencyButton({ big = false }: { big?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      onClick={async () => {
        if (!confirm("Parada de emergencia: se detienen nuevas operaciones y el modo automático. Los contratos ya abiertos se supervisan hasta su liquidación.")) return;
        setBusy(true);
        try {
          await api("/api/risk/emergency", { method: "POST" });
        } catch (e) {
          alert((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
      className={big ? "btn-down w-full py-4 text-base" : "flex items-center gap-1 rounded-xl bg-down px-2.5 py-2 text-xs font-bold text-white"}
      title="Parada de emergencia">
      <OctagonX size={big ? 20 : 16} /> <span className={big ? "" : "hidden sm:inline"}>STOP</span>
    </button>
  );
}

function ErrorToasts() {
  const errors = useRealtime((s) => s.errors);
  const { dismissError } = useRealtimeActions();
  if (!errors.length) return null;
  return (
    <div className="fixed right-3 top-16 z-50 space-y-2">
      {errors.map((e) => (
        <div key={e.id} className="fade-in flex max-w-sm items-start gap-2 rounded-xl border border-down/40 bg-panel p-3 text-sm shadow-xl">
          <span className="flex-1">{e.message}</span>
          <button onClick={() => dismissError(e.id)} className="text-muted" aria-label="Cerrar"><X size={16} /></button>
        </div>
      ))}
    </div>
  );
}
