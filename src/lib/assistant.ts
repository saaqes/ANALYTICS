import type { DigitSnapshot } from "./analysis";
import type { Signal, TradePlan } from "./types";

export interface AssistantContext {
  symbolName: string;
  price: number | null;
  snapshot: DigitSnapshot | null;
  signals: Signal[];
  loggedIn: boolean;
  accountLabel: string;
  balance: number | null;
  currency: string;
  plan: TradePlan;
  sessionProfit: number;
}

function money(value: number, currency: string): string {
  return `${value.toFixed(2)} ${currency}`;
}

export function answerQuestion(raw: string, ctx: AssistantContext): string {
  const text = raw.trim().toLowerCase();
  if (!text) return "Te escucho. Pregúntame por el último dígito, una sugerencia o cómo configurar la operación.";

  if (/hola|buenas|hey/.test(text)) {
    return `Hola. Estoy mirando ${ctx.symbolName}. Puedo decirte qué dígitos están saliendo, sugerir una entrada y preguntarte si la ejecutamos en demo o en real.`;
  }
  if (/riesgo|garant|seguro|siempre gana/.test(text)) {
    return "Ningún análisis de dígitos garantiza ganar. Los índices sintéticos de Deriv están pensados para ser aleatorios. Yo mido frecuencias, rachas y un backtest corto, y solo marco una entrada cuando esa muestra supera el punto de equilibrio del pago. Aun así puedes perder.";
  }
  if (/saldo|balance|cu[aá]nto tengo/.test(text)) {
    if (ctx.balance === null) return "Todavía no hay una cuenta de Deriv conectada. Entra con tu App ID y tu token para ver el saldo.";
    return `Tu cuenta ${ctx.accountLabel} tiene ${money(ctx.balance, ctx.currency)}. En esta sesión llevas ${money(ctx.sessionProfit, ctx.currency)}.`;
  }
  if (/[uú]ltimo d[ií]gito|que sali[oó]|d[ií]gito actual/.test(text)) {
    if (!ctx.snapshot || ctx.snapshot.last === null) return "Aún estoy cargando ticks. Dame un momento.";
    return `El último dígito de ${ctx.symbolName} es ${ctx.snapshot.last}. El precio ahora es ${ctx.price ?? "—"}.`;
  }
  if (/par|impar|frecuencia|porcentaje|estad/.test(text) && ctx.snapshot) {
    const view = ctx.snapshot;
    return `En la ventana actual, Par va ${(view.even * 100).toFixed(1)}% e Impar ${(view.odd * 100).toFixed(1)}%. El dígito más repetido es ${view.hottest} y el menos repetido es ${view.coldest}. La racha actual dura ${view.parityStreak} tick${view.parityStreak === 1 ? "" : "s"}.`;
  }
  if (/martin|martingala/.test(text)) {
    return ctx.plan.martingale
      ? `La martingala está activa, con factor ${ctx.plan.martingaleFactor} y máximo ${ctx.plan.maxSteps} pasos. Sube el importe después de una pérdida y puede vaciar la cuenta rápido.`
      : "La martingala está apagada. Si pierdes, el siguiente importe se mantiene igual, salvo que la actives en la confirmación.";
  }
  if (/demo|real|practic/.test(text)) {
    return `El plan actual usa cuenta ${ctx.plan.accountKind === "demo" ? "demo" : "real"}, importe ${ctx.plan.stake}, ${ctx.plan.tradeCount} operación(es) y modo ${ctx.plan.lossMode === "until-win" ? "seguir hasta ganar" : "una y reanalizar"}.`;
  }
  if (/suger|opera|entrada|momento|conviene|se[nñ]al/.test(text)) {
    const best = ctx.signals.find((signal) => signal.ready) ?? ctx.signals[0];
    if (!best) return "Todavía no hay suficientes ticks para sugerir nada.";
    if (!best.ready) {
      return `Ahora mismo no veo un momento claro. La mejor lectura es ${best.label}, con acierto de muestra ${(best.hitRate * 100).toFixed(1)}% frente a un equilibrio de ${(best.breakEven * 100).toFixed(1)}%. Prefiero esperar.`;
    }
    return `Veo un momento para ${best.label} en ${ctx.symbolName}. ${best.reason} En el backtest corto acertó ${(best.hitRate * 100).toFixed(1)}% y el equilibrio está en ${(best.breakEven * 100).toFixed(1)}%. ¿La hacemos? Dime si es demo o real, el importe, si usamos martingala y si es una operación o varias.`;
  }
  if (/ayuda|qu[eé] puedes|comandos/.test(text)) {
    return "Puedes preguntarme por el último dígito, el porcentaje de pares, el saldo, la martingala o si hay un buen momento. También puedo leerte las respuestas en voz alta.";
  }
  if (!ctx.loggedIn) {
    return "Puedo analizar el mercado sin cuenta. Para operar de verdad o en demo, conecta Deriv con tu App ID y tu token de API.";
  }
  return "Puedo ayudarte con el análisis de dígitos, la configuración de la operación o una sugerencia. Si quieres, pregunta: ¿hay un buen momento?";
}

export function opportunitySpeech(signal: Signal, symbolName: string): string {
  return `Hay un posible momento para ${signal.label} en ${symbolName}. ¿Quieres que prepare la operación?`;
}
