import { useEffect, useMemo, useRef, useState } from "react";
import { BinaryRain } from "./components/BinaryRain";
import { analyzeDigitsSafe, contractLabel, decimalsFromPip, lastDigit, snapshot } from "./lib/view";
import { answerQuestion, opportunitySpeech } from "./lib/assistant";
import {
  beginOAuth,
  buyContract,
  clearAuthInfo,
  connectPublic,
  DERIV_APP_ID,
  type DerivSocket,
  finishOAuth,
  listAccounts,
  loadHistory,
  openAccountSocket,
  preferredAccount,
  quoteContract,
  readAuthInfo,
  redirectUri,
  refreshAuth,
  watchContract,
} from "./lib/deriv";
import type { AccountKind, ChatMessage, DerivAccount, SettledTrade, Signal, Tick, TradePlan } from "./lib/types";
import { canListen, listenOnce, speak } from "./lib/voice";

const MARKETS = [
  { id: "R_100", name: "Volatility 100" },
  { id: "R_75", name: "Volatility 75" },
  { id: "R_50", name: "Volatility 50" },
  { id: "R_25", name: "Volatility 25" },
  { id: "R_10", name: "Volatility 10" },
  { id: "1HZ100V", name: "Volatility 100 (1s)" },
  { id: "1HZ75V", name: "Volatility 75 (1s)" },
  { id: "1HZ50V", name: "Volatility 50 (1s)" },
  { id: "1HZ25V", name: "Volatility 25 (1s)" },
  { id: "1HZ10V", name: "Volatility 10 (1s)" },
];

const DEFAULT_PLAN: TradePlan = {
  accountKind: "demo",
  stake: 1,
  martingale: false,
  martingaleFactor: 2.1,
  maxSteps: 4,
  tradeCount: 1,
  lossMode: "reanalyze",
  stopLoss: 15,
  takeProfit: 8,
};

type Tab = "mercado" | "operar" | "asistente" | "cuenta";

function uid(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default function App() {
  const [entered, setEntered] = useState(false);
  const [tab, setTab] = useState<Tab>("mercado");
  const [appId, setAppId] = useState(() => localStorage.getItem("dv_app") || DERIV_APP_ID);
  const [token, setToken] = useState(() => sessionStorage.getItem("dv_token") ?? localStorage.getItem("dv_token") ?? "");
  const [remember, setRemember] = useState(true);
  const [showTokenLogin, setShowTokenLogin] = useState(false);
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [symbol, setSymbol] = useState("R_100");
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [pipSize, setPipSize] = useState(2);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("Conectando con Deriv…");
  const [payouts, setPayouts] = useState<Record<string, number>>({});
  const [plan, setPlan] = useState<TradePlan>(DEFAULT_PLAN);
  const [voiceOn, setVoiceOn] = useState(true);
  const [listening, setListening] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "hello", role: "assistant", text: "Hola. Soy tu asistente de dígitos. Puedo analizar el mercado, sugerir un momento y preguntarte si operamos." },
  ]);
  const [draft, setDraft] = useState("");
  const [history, setHistory] = useState<SettledTrade[]>([]);
  const [toast, setToast] = useState("");
  const [offer, setOffer] = useState<Signal | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [winAmount, setWinAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoNote, setAutoNote] = useState("Esperando una lectura clara.");
  const [loginError, setLoginError] = useState("");
  const [running, setRunning] = useState(false);

  const publicRef = useRef<DerivSocket | null>(null);
  const tradeRef = useRef<DerivSocket | null>(null);
  const stopListen = useRef<(() => void) | null>(null);
  const offeredKey = useRef("");
  const snoozeUntil = useRef(0);
  const sessionProfit = useRef(0);
  const runLock = useRef(false);

  const decimals = decimalsFromPip(pipSize);
  const digits = useMemo(() => ticks.map((tick) => lastDigit(tick.quote, decimals)), [ticks, decimals]);
  const view = useMemo(() => (digits.length ? snapshot(digits, Math.min(100, digits.length)) : null), [digits]);
  const signals = useMemo(() => analyzeDigitsSafe(digits, payouts, plan.stake), [digits, payouts, plan.stake]);
  const market = MARKETS.find((item) => item.id === symbol) ?? MARKETS[0];
  const lastTick = ticks[ticks.length - 1];
  const best = signals.find((signal) => signal.ready && signal.contractType !== "DIGITMATCH") ?? null;

  useEffect(() => {
    const boot = async () => {
      const oauth = await finishOAuth();
      if (oauth) {
        setAppId(oauth.appId);
        setToken(oauth.token);
        await connectAccount(oauth.token, oauth.appId, "demo");
        setEntered(true);
        return;
      }
      let saved = readAuthInfo();
      if (!saved) {
        const raw = localStorage.getItem("auth_info");
        if (raw) {
          const expired = JSON.parse(raw) as { refresh_token?: string; app_id?: string; access_token?: string; expires_at?: number };
          if (expired.refresh_token && expired.app_id && expired.access_token) {
            saved = await refreshAuth({
              access_token: expired.access_token,
              refresh_token: expired.refresh_token,
              expires_at: expired.expires_at ?? 0,
              app_id: expired.app_id,
            });
          }
        }
      }
      if (!saved) return;
      setAppId(saved.app_id);
      setToken(saved.access_token);
      await connectAccount(saved.access_token, saved.app_id, "demo");
      setEntered(true);
    };
    boot().catch((error: Error) => setLoginError(error.message));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let socket: DerivSocket | null = null;
    let off: (() => void) | undefined;

    const start = async () => {
      try {
        socket = await connectPublic();
        if (cancelled) {
          socket.close();
          return;
        }
        publicRef.current = socket;
        setConnected(true);
        setStatus("Mercado en vivo");
        const historyTicks = await loadHistory(socket, symbol, 500);
        if (cancelled) return;
        setPipSize(historyTicks.pipSize);
        setTicks(historyTicks.ticks);
        off = socket.onMessage((message) => {
          if (message.msg_type !== "tick") return;
          const tick = message.tick as { epoch: number; quote: number; pip_size?: number; symbol?: string };
          if (tick.symbol && tick.symbol !== symbol) return;
          if (tick.pip_size) setPipSize(tick.pip_size);
          setTicks((current) => {
            if (current.length && current[current.length - 1].epoch >= tick.epoch) return current;
            return [...current.slice(-799), { epoch: tick.epoch, quote: tick.quote }];
          });
        });
        await socket.send({ ticks: symbol, subscribe: 1 });
      } catch (error) {
        if (!cancelled) {
          setConnected(false);
          setStatus(error instanceof Error ? error.message : "Sin conexión");
        }
      }
    };

    start();
    return () => {
      cancelled = true;
      off?.();
      socket?.close();
      publicRef.current = null;
    };
  }, [symbol]);

  useEffect(() => {
    const socket = publicRef.current;
    if (!socket || socket.status !== "open") return;
    const jobs: Array<[string, string | undefined]> = [
      ["DIGITEVEN", undefined],
      ["DIGITODD", undefined],
      ["DIGITOVER", "2"],
      ["DIGITUNDER", "7"],
    ];
    if (view) {
      jobs.push(["DIGITDIFF", String(view.hottest)], ["DIGITMATCH", String(view.coldest)]);
    }
    let cancelled = false;
    Promise.all(
      jobs.map(async ([contractType, barrier]) => {
        const quote = await quoteContract(socket, {
          symbol,
          contractType: contractType as Signal["contractType"],
          barrier,
          stake: plan.stake,
          currency: account?.currency ?? "USD",
          duration: 1,
        });
        return [`${contractType}${barrier ? `-${barrier}` : ""}`, quote.payout] as const;
      }),
    )
      .then((entries) => {
        if (!cancelled) setPayouts(Object.fromEntries(entries));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [symbol, plan.stake, account?.currency, view?.hottest, view?.coldest, connected]);

  useEffect(() => {
    offeredKey.current = "";
    snoozeUntil.current = 0;
  }, [symbol]);

  useEffect(() => {
    if (!best || running || confirmOpen || offer) return;
    if (ticks.length < 80) return;
    if (Date.now() < snoozeUntil.current) return;
    const key = `${symbol}:${best.id}`;
    if (offeredKey.current === key) return;
    offeredKey.current = key;
    setOffer(best);
    setAutoNote(`Momento detectado: ${best.label}`);
    const phrase = opportunitySpeech(best, market.name);
    pushAssistant(phrase);
    speak(phrase, voiceOn);
  }, [best, running, confirmOpen, offer, ticks.length, market.name, voiceOn, symbol]);

  function dismissOffer() {
    setOffer(null);
    setConfirmOpen(false);
    snoozeUntil.current = Date.now() + 90_000;
  }

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function pushAssistant(text: string) {
    setMessages((current) => [...current, { id: uid(), role: "assistant", text }]);
  }

  async function connectAccount(nextToken: string, nextAppId: string, kind: AccountKind) {
    const list = await listAccounts(nextToken, nextAppId);
    if (!list.length) throw new Error("Deriv no devolvió cuentas de opciones para este token.");
    const chosen = preferredAccount(list, kind);
    if (!chosen) throw new Error("No encontré una cuenta usable.");
    tradeRef.current?.close();
    const socket = await openAccountSocket(nextToken, nextAppId, chosen.account_id);
    tradeRef.current = socket;
    socket.send({ balance: 1, subscribe: 1 }).catch(() => undefined);
    socket.onMessage((message) => {
      if (message.msg_type !== "balance") return;
      const payload = message.balance as { balance?: number };
      if (typeof payload?.balance === "number") setBalance(payload.balance);
    });
    setAccounts(list);
    setAccount(chosen);
    setBalance(chosen.balance);
    setPlan((current) => ({ ...current, accountKind: chosen.account_type }));
    sessionStorage.setItem("dv_token", nextToken);
    localStorage.setItem("dv_app", nextAppId);
    if (remember) localStorage.setItem("dv_token", nextToken);
    else localStorage.removeItem("dv_token");
  }

  function logout() {
    tradeRef.current?.close();
    tradeRef.current = null;
    clearAuthInfo();
    setToken("");
    setAccounts([]);
    setAccount(null);
    setBalance(null);
    setEntered(false);
    setTab("mercado");
  }

  async function onTokenLogin() {
    setLoginError("");
    setBusy(true);
    try {
      if (!appId.trim() || !token.trim()) throw new Error("Escribe el App ID y el token de Deriv.");
      await connectAccount(token.trim(), appId.trim(), "demo");
      setEntered(true);
      setToast("Cuenta demo conectada");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "No se pudo iniciar sesión");
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount(kind: AccountKind) {
    if (!token || !appId) {
      setToast("Conecta Deriv para cambiar de cuenta");
      return;
    }
    setBusy(true);
    try {
      await connectAccount(token, appId, kind);
      setToast(kind === "demo" ? "Ahora estás en demo" : "Cuenta real activa. Opera solo lo que puedas perder.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "No se pudo cambiar de cuenta");
    } finally {
      setBusy(false);
    }
  }

  function askAssistant(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setMessages((current) => [...current, { id: uid(), role: "user", text: clean }]);
    const reply = answerQuestion(clean, {
      symbolName: market.name,
      price: lastTick?.quote ?? null,
      snapshot: view,
      signals,
      loggedIn: Boolean(account),
      accountLabel: account ? `${account.account_type} ${account.account_id}` : "sin cuenta",
      balance,
      currency: account?.currency ?? "USD",
      plan,
      sessionProfit: sessionProfit.current,
    });
    pushAssistant(reply);
    speak(reply, voiceOn);
    if (/s[ií]|hazla|opera|confirmo|dale/.test(clean.toLowerCase()) && offer) {
      setConfirmOpen(true);
    }
    setDraft("");
  }

  function toggleMic() {
    if (listening) {
      stopListen.current?.();
      setListening(false);
      return;
    }
    if (!canListen()) {
      setToast("Este navegador no permite el micrófono para voz");
      return;
    }
    setListening(true);
    setToast("Escuchando… habla ahora");
    let heard = false;
    stopListen.current = listenOnce(
      (text) => {
        heard = true;
        askAssistant(text);
      },
      () => {
        setListening(false);
        if (!heard) setToast("No escuché una frase. Prueba otra vez o escribe la pregunta.");
      },
    );
  }

  async function executePlan() {
    if (!offer) return;
    if (!account || !tradeRef.current) {
      setToast("Conecta tu cuenta de Deriv para operar");
      setTab("cuenta");
      return;
    }
    if (plan.accountKind === "real" && account.account_type !== "real") {
      await switchAccount("real");
    }
    if (plan.accountKind === "demo" && account.account_type !== "demo") {
      await switchAccount("demo");
    }
    setConfirmOpen(false);
    setOffer(null);
    snoozeUntil.current = Date.now() + 90_000;
    await runSequence(offer);
  }

  async function runSequence(signal: Signal) {
    if (runLock.current) return;
    const socket = tradeRef.current;
    const currentAccount = account;
    if (!socket || !currentAccount) return;
    runLock.current = true;
    setRunning(true);
    let stake = plan.stake;
    let completed = 0;
    let profit = 0;
    const targetWins = plan.lossMode === "until-win" ? 1 : plan.tradeCount;
    const maxAttempts = plan.lossMode === "until-win" ? plan.maxSteps : plan.tradeCount;

    try {
      while (completed < maxAttempts) {
        if (profit <= -Math.abs(plan.stopLoss)) {
          setAutoNote("Se alcanzó el stop de pérdida. Me detengo y vuelvo a analizar.");
          break;
        }
        if (profit >= plan.takeProfit && profit > 0) {
          setAutoNote("Se alcanzó el objetivo de ganancia.");
          break;
        }
        setAutoNote(`Operando ${signal.label} con ${stake.toFixed(2)} ${currentAccount.currency}…`);
        const quote = await quoteContract(socket, {
          symbol,
          contractType: signal.contractType,
          barrier: signal.barrier,
          stake,
          currency: currentAccount.currency,
          duration: 1,
        });
        const contractId = await buyContract(socket, quote.id, quote.askPrice);
        const settled = await waitForSettlement(socket, contractId);
        const won = settled.status === "won";
        const tradeProfit = Number(settled.profit ?? 0);
        profit += tradeProfit;
        sessionProfit.current += tradeProfit;
        completed += 1;
        const record: SettledTrade = {
          id: uid(),
          contractId,
          symbol,
          label: contractLabel(signal.contractType, signal.barrier),
          stake,
          profit: tradeProfit,
          status: won ? "won" : "lost",
          accountKind: currentAccount.account_type,
          at: Date.now(),
        };
        setHistory((current) => [record, ...current].slice(0, 40));

        if (won) {
          setWinAmount(tradeProfit);
          const phrase = `Has ganado ${tradeProfit.toFixed(2)} ${currentAccount.currency}.`;
          speak(phrase, voiceOn);
          pushAssistant(phrase);
          if (plan.lossMode === "until-win" || completed >= targetWins) break;
          stake = plan.stake;
        } else {
          const phrase = `La operación se perdió. Resultado ${tradeProfit.toFixed(2)} ${currentAccount.currency}.`;
          speak(phrase, voiceOn);
          pushAssistant(phrase);
          if (plan.lossMode === "reanalyze") {
            setAutoNote("Perdió. Me detengo, busco otra lectura y te aviso cuando vuelva a haber un momento.");
            break;
          }
          if (plan.martingale) stake = Number((stake * plan.martingaleFactor).toFixed(2));
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "La operación no se pudo completar";
      setToast(message);
      speak(message, voiceOn);
    } finally {
      runLock.current = false;
      setRunning(false);
    }
  }

  function waitForSettlement(socket: DerivSocket, contractId: number): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        stop();
        reject(new Error("El contrato tardó demasiado en cerrarse"));
      }, 30000);
      const stop = watchContract(socket, contractId, (contract) => {
        if (Number(contract.is_sold) === 1 || contract.status === "won" || contract.status === "lost") {
          window.clearTimeout(timer);
          stop();
          resolve(contract);
        }
      });
    });
  }

  if (!entered) {
    return (
      <>
        <BinaryRain />
        <main className="login">
          <section className="card">
            <p className="muted">API oficial de Deriv</p>
            <h1>Dígito Vivo</h1>
            <p>Analiza el último dígito en vivo, recibe sugerencias y opera en demo o real desde el PC o el teléfono.</p>
            <div className="form-grid">
              {loginError ? <p className="loss-note">{loginError}</p> : null}
              <button
                className="btn"
                disabled={busy}
                onClick={() => beginOAuth(DERIV_APP_ID).catch((error: Error) => setLoginError(error.message))}
              >
                Iniciar sesión con Deriv
              </button>
              <button
                className="ghost"
                disabled={busy}
                onClick={() => beginOAuth(DERIV_APP_ID, true).catch((error: Error) => setLoginError(error.message))}
              >
                Crear cuenta en Deriv
              </button>
              <button className="ghost" onClick={() => setEntered(true)}>Ver el analizador sin operar</button>
              <button className="ghost" onClick={() => setShowTokenLogin((value) => !value)}>
                {showTokenLogin ? "Ocultar acceso con token" : "Entrar con token de API"}
              </button>
              {showTokenLogin ? (
                <>
                  <label>
                    App ID de Deriv
                    <input value={appId} onChange={(event) => setAppId(event.target.value)} placeholder="Tu App ID" autoComplete="off" />
                  </label>
                  <label>
                    Token PAT
                    <input value={token} onChange={(event) => setToken(event.target.value)} placeholder="pat_…" type="password" autoComplete="off" />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
                    Recordar en este dispositivo
                  </label>
                  <button className="btn" disabled={busy} onClick={onTokenLogin}>Entrar con token</button>
                </>
              ) : null}
            </div>
            <p className="risk">
              El inicio de sesión abre la página oficial de Deriv. Para que vuelva a esta app, la URL de retorno registrada en Deriv debe ser exactamente {redirectUri()}.
              El trading puede perder todo el importe. Empieza en demo.
            </p>
          </section>
        </main>
      </>
    );
  }

  return (
    <>
      <BinaryRain />
      <div className="app-shell">
        <header className="topbar">
          <div className="brand">
            <strong>Dígito Vivo</strong>
            <span>{status} · {market.name}</span>
          </div>
          <div className="pills">
            <span className={`pill ${connected ? "live" : ""}`}>{connected ? "En vivo" : "Sin feed"}</span>
            <span className={`pill ${account?.account_type === "real" ? "real" : "demo"}`}>
              {account ? `${account.account_type.toUpperCase()} ${balance?.toFixed(2) ?? "—"} ${account.currency}` : "Solo análisis"}
            </span>
          </div>
        </header>

        <nav className="desktop-nav" style={{ marginTop: 12 }}>
          {(["mercado", "operar", "asistente", "cuenta"] as Tab[]).map((item) => (
            <button key={item} className={tab === item ? "btn" : "ghost"} onClick={() => setTab(item)}>
              {item}
            </button>
          ))}
        </nav>

        {(tab === "mercado" || tab === "operar") && (
          <section className="layout">
            <article className="card">
              <div className="controls">
                <label>
                  Mercado
                  <select value={symbol} onChange={(event) => setSymbol(event.target.value)}>
                    {MARKETS.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Ticks leídos
                  <input value={String(ticks.length)} readOnly />
                </label>
              </div>
              <div className="hero-price" style={{ marginTop: 14 }}>
                <div>
                  <p className="muted">Precio actual</p>
                  <p className="price">{lastTick ? lastTick.quote.toFixed(decimals) : "—"}</p>
                </div>
                <div className="digit-now" key={view?.last ?? "x"}>{view?.last ?? "–"}</div>
              </div>
              <div className="digit-row" style={{ marginTop: 14 }}>
                {digits.slice(-10).map((digit, index) => (
                  <div className="digit-chip" key={`${digit}-${index}`}>{digit}</div>
                ))}
              </div>
            </article>

            <article className="card">
              <h2>Frecuencia de dígitos</h2>
              <div className="bars">
                {Array.from({ length: 10 }, (_, digit) => (
                  <div className="bar" key={digit}>
                    <span>{digit}</span>
                    <i style={{ width: `${Math.max(6, (view?.freqs[digit] ?? 0) * 320)}%` }} />
                    <span>{((view?.freqs[digit] ?? 0) * 100).toFixed(0)}%</span>
                  </div>
                ))}
              </div>
              <p className="muted" style={{ marginTop: 10 }}>
                Par {(view ? view.even * 100 : 0).toFixed(1)}% · Impar {(view ? view.odd * 100 : 0).toFixed(1)}% · racha {view?.parityStreak ?? 0}
              </p>
            </article>

            <article className="card span-2">
              <h2>Momentos y señales</h2>
              <p className="muted">{autoNote}</p>
              <div className="signal-list" style={{ marginTop: 10 }}>
                {signals.map((signal) => (
                  <div className={`signal ${signal.ready ? "ready" : ""}`} key={signal.id}>
                    <strong>
                      <span>{signal.label}</span>
                      <span>{signal.ready ? "Momento" : "Esperar"} · {signal.score}</span>
                    </strong>
                    <span className="muted">{signal.reason}</span>
                    <span className="muted">
                      Muestra {(signal.hitRate * 100).toFixed(1)}% · equilibrio {(signal.breakEven * 100).toFixed(1)}% · {signal.sample} casos
                    </span>
                    <button
                      className="ghost"
                      disabled={running}
                      onClick={() => {
                        setOffer(signal);
                        setConfirmOpen(true);
                      }}
                    >
                      Preparar {signal.label}
                    </button>
                  </div>
                ))}
              </div>
              <p className="risk">
                Esto no garantiza ganancias. Una señal solo se marca como momento cuando el backtest corto supera el pago de equilibrio. Puedes perder.
              </p>
            </article>
          </section>
        )}

        {tab === "asistente" && (
          <section className="layout">
            <article className="card span-2">
              <h2>Asistente</h2>
              <div className="chat-log">
                {messages.map((message) => (
                  <div key={message.id} className={`bubble ${message.role}`}>{message.text}</div>
                ))}
              </div>
              <div className="composer">
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") askAssistant(draft);
                  }}
                  placeholder="Pregunta o di: ¿hay un buen momento?"
                />
                <button className="btn" onClick={() => askAssistant(draft)}>Enviar</button>
                <button className={listening ? "danger" : "ghost"} onClick={toggleMic}>{listening ? "Oyendo" : "Mic"}</button>
              </div>
              <label className="check" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={voiceOn} onChange={(event) => setVoiceOn(event.target.checked)} />
                Responder por el altavoz
              </label>
            </article>
          </section>
        )}

        {tab === "cuenta" && (
          <section className="layout">
            <article className="card">
              <h2>Cuenta Deriv</h2>
              {account ? (
                <>
                  <p>{account.account_id} · {account.account_type}</p>
                  <p className="price">{balance?.toFixed(2)} {account.currency}</p>
                  <div className="controls">
                    <button className="ghost" disabled={busy} onClick={() => switchAccount("demo")}>Usar demo</button>
                    <button className="danger" disabled={busy} onClick={() => switchAccount("real")}>Usar real</button>
                  </div>
                  <p className="muted">Cuentas: {accounts.map((item) => `${item.account_id} (${item.account_type})`).join(" · ")}</p>
                  <button className="ghost" onClick={logout}>Cerrar sesión</button>
                </>
              ) : (
                <div className="form-grid">
                  <button className="btn" onClick={() => beginOAuth(DERIV_APP_ID).catch((error: Error) => setToast(error.message))}>
                    Iniciar sesión con Deriv
                  </button>
                  <button className="ghost" onClick={() => beginOAuth(DERIV_APP_ID, true).catch((error: Error) => setToast(error.message))}>
                    Crear cuenta en Deriv
                  </button>
                </div>
              )}
            </article>
            <article className="card">
              <h2>Historial de esta sesión</h2>
              <div className="history">
                {history.length === 0 ? <p className="muted">Todavía no hay operaciones.</p> : null}
                {history.map((trade) => (
                  <article key={trade.id}>
                    <span>{trade.label} · {trade.accountKind}</span>
                    <span className={trade.status === "won" ? "pill live" : "loss-note"}>
                      {trade.profit.toFixed(2)}
                    </span>
                  </article>
                ))}
              </div>
            </article>
          </section>
        )}
      </div>

      <nav className="dock">
        {(["mercado", "operar", "asistente", "cuenta"] as Tab[]).map((item) => (
          <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </nav>

      {offer && !confirmOpen ? (
        <div className="overlay">
          <div className="modal">
            <h2>Posible operación</h2>
            <p>{offer.label} en {market.name}. {offer.reason}</p>
            <p className="muted">¿Quieres prepararla? Puedes elegir demo o real, el importe y la martingala.</p>
            <div className="controls">
              <button className="ghost" onClick={dismissOffer}>Ahora no</button>
              <button className="btn" onClick={() => setConfirmOpen(true)}>Sí, configurar</button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmOpen && offer ? (
        <div className="overlay">
          <div className="modal">
            <h2>Confirmar {offer.label}</h2>
            <div className="form-grid">
              <label>
                Cuenta
                <select value={plan.accountKind} onChange={(event) => setPlan({ ...plan, accountKind: event.target.value as AccountKind })}>
                  <option value="demo">Demo, para practicar</option>
                  <option value="real">Real</option>
                </select>
              </label>
              <label>
                Importe
                <input type="number" min={0.35} step={0.01} value={plan.stake} onChange={(event) => setPlan({ ...plan, stake: Number(event.target.value) })} />
              </label>
              <label>
                Martingala
                <select value={plan.martingale ? "si" : "no"} onChange={(event) => setPlan({ ...plan, martingale: event.target.value === "si" })}>
                  <option value="no">Sin martingala</option>
                  <option value="si">Con martingala</option>
                </select>
              </label>
              <label>
                Si pierde
                <select value={plan.lossMode} onChange={(event) => setPlan({ ...plan, lossMode: event.target.value as TradePlan["lossMode"] })}>
                  <option value="reanalyze">Hacer una y, si pierde, reanalizar</option>
                  <option value="until-win">Seguir hasta ganar o llegar al máximo</option>
                </select>
              </label>
              <label>
                Operaciones
                <input type="number" min={1} max={12} value={plan.tradeCount} onChange={(event) => setPlan({ ...plan, tradeCount: Number(event.target.value) })} />
              </label>
              <label>
                Máximo de pasos
                <input type="number" min={1} max={8} value={plan.maxSteps} onChange={(event) => setPlan({ ...plan, maxSteps: Number(event.target.value) })} />
              </label>
            </div>
            {plan.accountKind === "real" ? <p className="risk">Vas a usar dinero real. Una racha de pérdidas puede consumir el saldo.</p> : null}
            <div className="controls" style={{ marginTop: 12 }}>
              <button className="ghost" onClick={dismissOffer}>Cancelar</button>
              <button className="btn" disabled={running} onClick={executePlan}>Operar ahora</button>
            </div>
          </div>
        </div>
      ) : null}

      {winAmount !== null ? (
        <div className="overlay" onClick={() => setWinAmount(null)}>
          <div className="win-banner">
            <h2>Has ganado {winAmount.toFixed(2)} {account?.currency ?? "USD"}</h2>
            <p>La operación se cerró a favor. Toca para seguir.</p>
          </div>
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </>
  );
}
