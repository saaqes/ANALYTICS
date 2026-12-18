"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link2, Link2Off, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { api, fmtMoney } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import type { RiskSettings } from "@/lib/shared/risk";
import { EmergencyButton } from "@/components/AppShell";
import { Badge, Section } from "@/components/ui";

interface RiskRes {
  settings: RiskSettings;
  session: { id: string; startedAt: string; wins: number; losses: number; consecutiveLosses: number; grossProfit: number; grossLoss: number; halted: boolean; haltReason: string | null } | null;
  remaining?: { losses: number; money: number };
}

const RISK_FIELDS: { key: keyof RiskSettings; label: string; step?: number; nullable?: boolean }[] = [
  { key: "maxLossesPerSession", label: "Máx. contratos perdidos por sesión" },
  { key: "maxConsecutiveLosses", label: "Máx. pérdidas consecutivas" },
  { key: "maxSessionLoss", label: "Límite monetario de pérdidas", step: 0.01 },
  { key: "profitTarget", label: "Objetivo de ganancias (opcional)", step: 0.01, nullable: true },
  { key: "maxStake", label: "Importe máximo por contrato", step: 0.01 },
  { key: "maxOpenExposure", label: "Exposición máxima simultánea", step: 0.01 },
  { key: "maxOpenContracts", label: "Máx. contratos abiertos" },
  { key: "duplicateWindowMs", label: "Ventana anti-duplicados (ms)" },
];

export default function AjustesPage() {
  return (
    <Suspense>
      <Ajustes />
    </Suspense>
  );
}

function Ajustes() {
  const { me, refresh } = useApp();
  const params = useSearchParams();
  const [risk, setRisk] = useState<RiskRes | null>(null);
  const [draft, setDraft] = useState<RiskSettings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadRisk = () => api<RiskRes>("/api/risk").then((r) => { setRisk(r); setDraft(r.settings); }).catch(() => undefined);
  useEffect(() => { void loadRisk(); }, []);

  useEffect(() => {
    const d = params.get("deriv");
    if (d === "ok") setMsg({ ok: true, text: "Cuenta de Deriv conectada correctamente." });
    if (d === "error") setMsg({ ok: false, text: `Deriv: ${params.get("reason") ?? "error de autorización"}` });
    if (d === "not_configured") setMsg({ ok: false, text: "El servidor no tiene configurado DERIV_CLIENT_ID / DERIV_REDIRECT_URI. Consulta el README." });
  }, [params]);

  const doAction = async (name: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(name);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
      await refresh();
      await loadRisk();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const d = me?.deriv;
  const cur = d?.accounts.find((a) => a.account_id === d.activeAccountId)?.currency ?? "USD";

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      {msg && <div className={`card p-3 text-sm ${msg.ok ? "border-up/50 text-up" : "border-down/50 text-down"}`}>{msg.text}</div>}

      <Section title="Cuenta de Deriv" right={d?.connected ? <Badge tone={d.expired ? "down" : "up"}>{d.expired ? "Autorización caducada" : "Conectada"}</Badge> : <Badge>Sin conectar</Badge>}>
        {!d?.configured && <p className="mb-3 text-sm text-warn">Falta configurar la aplicación OAuth de Deriv en el servidor (ver README → «Registrar la aplicación en Deriv»).</p>}
        {d?.connected ? (
          <div className="space-y-3">
            <div className="space-y-2">
              {d.accounts.map((a) => (
                <div key={a.account_id} className={`flex items-center gap-3 rounded-xl border p-3 ${a.account_id === d.activeAccountId ? "border-accent" : "border-line"}`}>
                  <Badge tone={a.account_type === "real" ? "warn" : "accent"}>{a.account_type === "real" ? "REAL" : "DEMO"}</Badge>
                  <div className="flex-1">
                    <div className="font-semibold">{a.account_id}</div>
                    <div className="text-xs text-muted">{a.currency} · {a.status}</div>
                  </div>
                  <div className="font-bold">{a.balance != null ? fmtMoney(Number(a.balance), a.currency) : "—"}</div>
                  {a.account_id !== d.activeAccountId && (
                    <button className="btn-ghost px-3 py-2 text-xs" disabled={!!busy}
                      onClick={() => {
                        if (a.account_type === "real" && !confirm("Vas a activar una cuenta REAL. ¿Continuar?")) return;
                        void doAction("select", () => api("/api/deriv/select", { method: "POST", json: { accountId: a.account_id } }), `Cuenta ${a.account_id} activa`);
                      }}>Usar</button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn-ghost" disabled={!!busy} onClick={() => doAction("refresh", () => api("/api/deriv/accounts"), "Cuentas actualizadas")}>
                {busy === "refresh" ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Actualizar cuentas
              </button>
              <a href="/api/deriv/authorize" className="btn-ghost"><Link2 size={16} /> Volver a autorizar</a>
              <button className="btn-ghost text-down" disabled={!!busy}
                onClick={() => confirm("¿Desconectar Deriv? Se borrará el token cifrado del servidor.") && doAction("disc", () => api("/api/deriv/disconnect", { method: "POST" }), "Cuenta desconectada")}>
                <Link2Off size={16} /> Desconectar
              </button>
            </div>
            {d.expiresAt && <p className="text-xs text-muted">La autorización caduca el {new Date(d.expiresAt).toLocaleString("es")}. Deriv no emite tokens de renovación: tendrás que volver a autorizar.</p>}
          </div>
        ) : (
          <a href="/api/deriv/authorize" className="btn-primary"><Link2 size={16} /> Conectar con Deriv</a>
        )}
      </Section>

      <Section title="Cuentas reales">
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={me?.settings.realTradingEnabled ?? false} disabled={!me?.settings.realTradingAllowedByServer || !!busy}
            onChange={(e) => {
              const v = e.target.checked;
              if (v && !confirm("Activar la operativa con dinero real. Asegúrate de haber probado todo con la cuenta demo. ¿Continuar?")) return;
              void doAction("real", () => api("/api/settings", { method: "PUT", json: { realTradingEnabled: v } }));
            }} />
          <span>
            Permitir operaciones en cuentas reales.
            {!me?.settings.realTradingAllowedByServer && <span className="block text-xs text-warn">Bloqueado por el servidor (ALLOW_REAL_TRADING=false).</span>}
          </span>
        </label>
      </Section>

      <Section title="NEXORA Risk Shield" right={<ShieldCheck className="text-accent" size={18} />}>
        <div id="riesgo" />
        {risk?.session && (
          <div className={`mb-4 rounded-xl p-3 text-sm ${risk.session.halted ? "bg-down/10" : "bg-panel-2"}`}>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>Sesión desde {new Date(risk.session.startedAt).toLocaleString("es")}</span>
              <span>Ganadas <b className="text-up">{risk.session.wins}</b></span>
              <span>Perdidas <b className="text-down">{risk.session.losses}</b></span>
              <span>Consecutivas <b>{risk.session.consecutiveLosses}</b></span>
              <span>Neto <b>{fmtMoney(risk.session.grossProfit - risk.session.grossLoss, cur)}</b></span>
            </div>
            {risk.session.halted && <p className="mt-2 font-semibold text-down">Detenida: {risk.session.haltReason}</p>}
            <button className="btn-ghost mt-3 px-3 py-2 text-xs" disabled={!!busy}
              onClick={() => confirm("Reiniciar los contadores abre una sesión nueva. Solo hazlo si has revisado los resultados. ¿Continuar?") &&
                doAction("reset", () => api("/api/risk/reset", { method: "POST", json: { confirm: true } }), "Nueva sesión de riesgo iniciada")}>
              Iniciar nueva sesión (reiniciar contadores)
            </button>
          </div>
        )}
        {draft && (
          <div className="grid gap-3 sm:grid-cols-2">
            {RISK_FIELDS.map((f) => (
              <div key={f.key}>
                <label className="label">{f.label}</label>
                <input type="number" step={f.step ?? 1} min={0} className="input"
                  value={draft[f.key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value === "" && f.nullable ? null : Number(e.target.value) })} />
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary" disabled={!!busy || !draft}
            onClick={() => doAction("risk", () => api("/api/risk", { method: "PUT", json: draft }), "Límites guardados")}>Guardar límites</button>
          <div className="w-full sm:ml-auto sm:w-56"><EmergencyButton big /></div>
        </div>
        <p className="mt-3 text-xs text-muted">
          Los límites se aplican en el servidor antes de cada compra, sea manual, por voz o automática; la IA no puede saltarlos. Al alcanzar un límite la
          sesión se detiene y no se reactiva sola. Los contratos ya comprados se supervisan hasta su liquidación: detener no garantiza poder cancelarlos.
        </p>
      </Section>
    </div>
  );
}
