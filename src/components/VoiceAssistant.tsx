"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, Mic, MicOff, Send, Sparkles, Square, Volume2, VolumeX, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";

interface Msg {
  id: string | number;
  role: "user" | "assistant";
  content: string;
}

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
};

function getRecognition(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * NEXORA Voice: chat escrito + voz (Web Speech API o transcripción en servidor).
 * El micrófono solo escucha mientras está activado por el usuario; solo se envían resultados finales.
 * Las operaciones requieren decir o escribir «Confirmo» (validado en el servidor) o pulsar Confirmar.
 */
export function VoiceAssistant({ compact = false }: { compact?: boolean }) {
  const { me, refresh } = useApp();
  const prefs = me?.settings.preferences ?? {};
  const [messages, setMessages] = useState<Msg[]>([]);
  const [pending, setPending] = useState<{ id: string; summary: string } | null>(null);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lang, setLang] = useState<"es" | "en">(prefs.lang ?? "es");
  const [speak, setSpeak] = useState(prefs.speak ?? true);
  const [rate, setRate] = useState(prefs.voiceRate ?? 1);
  const [voiceName, setVoiceName] = useState(prefs.voiceName ?? "");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const recRef = useRef<Recognition | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ messages: Msg[]; pending: { id: string; summary: string } | null }>("/api/assistant")
      .then((r) => {
        setMessages(r.messages);
        setPending(r.pending);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const load = () => setVoices(speechSynthesis.getVoices());
    load();
    speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, []);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [messages, thinking]);

  const savePrefs = (p: Record<string, unknown>) => api("/api/settings", { method: "PUT", json: { preferences: p } }).then(refresh).catch(() => undefined);

  const stopSpeaking = () => {
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    setSpeaking(false);
  };

  const say = useCallback(
    (t: string) => {
      if (!speak || typeof speechSynthesis === "undefined" || !t) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = lang === "es" ? "es-ES" : "en-US";
      u.rate = rate;
      const v = voices.find((x) => x.name === voiceName);
      if (v) u.voice = v;
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      speechSynthesis.speak(u);
    },
    [speak, lang, rate, voices, voiceName],
  );

  const send = useCallback(
    async (content: string, source: "voice" | "text", confidence?: number) => {
      const t = content.trim();
      if (!t) return;
      stopSpeaking();
      setMessages((m) => [...m, { id: `u${Date.now()}`, role: "user", content: t }]);
      setThinking(true);
      try {
        const r = await api<{ reply: string; pending?: { id: string; summary: string } | null }>("/api/assistant", {
          method: "POST",
          json: { text: t, source, confidence },
        });
        setMessages((m) => [...m, { id: `a${Date.now()}`, role: "assistant", content: r.reply }]);
        setPending(r.pending ?? null);
        say(r.reply);
      } catch (e) {
        setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: (e as Error).message }]);
      } finally {
        setThinking(false);
      }
    },
    [say],
  );

  const startListening = async () => {
    stopSpeaking(); // permite interrumpir al asistente
    const R = getRecognition();
    if (R) {
      const rec = new R();
      rec.lang = lang === "es" ? "es-ES" : "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (e: any) => {
        let fin = "";
        let conf: number | undefined;
        let inter = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) {
            fin += r[0].transcript;
            conf = r[0].confidence || undefined;
          } else inter += r[0].transcript;
        }
        setInterim(inter);
        if (fin) {
          setInterim("");
          void send(fin, "voice", conf);
        }
      };
      rec.onerror = (e: any) => {
        if (e.error !== "no-speech" && e.error !== "aborted") setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: `Micrófono: ${e.error}` }]);
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
      return;
    }
    // Alternativa: grabación + transcripción en el servidor (con reducción de ruido del dispositivo)
    if (!me?.assistant.transcription) {
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: "Este navegador no admite reconocimiento de voz y la transcripción alternativa no está configurada. Usa el chat escrito." }]);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
      const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "";
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        if (blob.size < 2000) return;
        setInterim("Transcribiendo…");
        const fd = new FormData();
        fd.append("audio", blob);
        fd.append("lang", lang);
        try {
          const r = await fetch("/api/voice/transcribe", { method: "POST", body: fd });
          const j = await r.json();
          setInterim("");
          if (!r.ok) throw new Error(j?.error?.message ?? "Error de transcripción");
          await send(j.text, "voice");
        } catch (e) {
          setInterim("");
          setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: (e as Error).message }]);
        }
      };
      mediaRef.current = mr;
      mr.start();
      setListening(true);
      setTimeout(() => mr.state === "recording" && mr.stop(), 12_000);
    } catch (e) {
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: `Micrófono no disponible: ${(e as Error).message}` }]);
    }
  };

  const stopListening = () => {
    recRef.current?.stop();
    if (mediaRef.current?.state === "recording") mediaRef.current.stop();
    setListening(false);
  };

  return (
    <div className={`flex flex-col ${compact ? "h-[70dvh]" : "h-[calc(100dvh-9rem)] lg:h-[calc(100dvh-6rem)]"}`}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkles size={18} className="text-accent" />
        <span className="font-bold">NEXORA Voice</span>
        {!me?.assistant.llm && <span className="text-[10px] text-muted">modo comandos</span>}
        <div className="ml-auto flex items-center gap-1">
          <select value={lang} onChange={(e) => { const v = e.target.value as "es" | "en"; setLang(v); void savePrefs({ lang: v }); }} className="rounded-lg bg-panel-2 px-2 py-1 text-xs">
            <option value="es">ES</option>
            <option value="en">EN</option>
          </select>
          <button onClick={() => { setSpeak(!speak); void savePrefs({ speak: !speak }); if (speak) stopSpeaking(); }} className="rounded-lg p-1.5 text-muted" aria-label="Voz">
            {speak ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
        </div>
      </div>
      {!compact && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          <label className="flex items-center gap-1">Voz
            <select value={voiceName} onChange={(e) => { setVoiceName(e.target.value); void savePrefs({ voiceName: e.target.value }); }} className="max-w-48 rounded-lg bg-panel-2 px-2 py-1">
              <option value="">Predeterminada</option>
              {voices.filter((v) => v.lang.startsWith(lang)).map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1">Velocidad
            <input type="range" min={0.6} max={1.6} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} onMouseUp={() => savePrefs({ voiceRate: rate })} onTouchEnd={() => savePrefs({ voiceRate: rate })} />
            <span className="w-8 tabular-nums">{rate.toFixed(1)}×</span>
          </label>
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {!messages.length && (
          <div className="space-y-2 text-sm text-muted">
            <p>Prueba: «Analiza el mercado Volatility 75», «¿Cuál es el dígito menos frecuente?», «Realiza una operación Differs al número seis con un dólar», «¿Cuál es mi saldo?».</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`fade-in flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm ${m.role === "user" ? "bg-accent text-white" : "bg-panel-2"}`}>{m.content}</div>
          </div>
        ))}
        {thinking && <div className="flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> NEXORA está pensando…</div>}
        <div ref={endRef} />
      </div>

      {pending && (
        <div className="fade-in mx-4 mb-2 rounded-2xl border border-warn/50 bg-warn/10 p-3 text-sm">
          <p className="mb-2 font-semibold">{pending.summary}</p>
          <div className="flex gap-2">
            <button onClick={() => send("Confirmo", "text")} className="btn-primary flex-1 py-2">Confirmar</button>
            <button onClick={() => send("Cancelar", "text")} className="btn-ghost flex-1 py-2">Cancelar</button>
          </div>
          <p className="mt-1 text-[11px] text-muted">Caduca en 60 s. También puedes decir «Confirmo».</p>
        </div>
      )}

      <div className="pb-safe border-t border-line p-3">
        {(listening || interim) && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-panel-2 px-3 py-2 text-sm">
            {listening && <span className="wave flex h-6 items-center text-accent"><span /><span /><span /><span /><span /></span>}
            <span className="truncate text-muted">{interim || "Escuchando…"}</span>
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); void send(text, "text"); setText(""); }} className="flex items-center gap-2">
          <button type="button" onClick={listening ? stopListening : startListening}
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition ${listening ? "bg-down" : "bg-accent"}`}
            aria-label={listening ? "Detener micrófono" : "Hablar"}>
            {listening && <span className="absolute inset-0 animate-ping rounded-full bg-down/40" />}
            {listening ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
          {speaking && (
            <button type="button" onClick={stopSpeaking} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-panel-2" aria-label="Interrumpir">
              <Square size={16} />
            </button>
          )}
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Escribe a NEXORA…" maxLength={1000} className="input h-12 flex-1" />
          <button type="submit" disabled={!text.trim() || thinking} className="btn-primary h-12 w-12 p-0" aria-label="Enviar"><Send size={18} /></button>
        </form>
      </div>
    </div>
  );
}

export function VoiceFab() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  if (path.startsWith("/asistente")) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="NEXORA Voice"
        className="fixed bottom-24 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-white shadow-2xl shadow-accent/40 transition hover:scale-105 lg:bottom-6">
        <Mic size={24} />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/50 sm:p-4" onClick={() => setOpen(false)}>
          <div className="fade-in relative w-full overflow-hidden rounded-t-3xl border border-line bg-panel sm:max-w-md sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setOpen(false)} className="absolute right-3 top-3 z-10 hidden text-muted" aria-label="Cerrar"><X /></button>
            <VoiceAssistant compact />
          </div>
        </div>
      )}
    </>
  );
}
