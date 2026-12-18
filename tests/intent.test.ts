import { describe, expect, it } from "vitest";
import { isCancel, isConfirmation, matchSymbol, parseCommand } from "@/lib/shared/intent";

describe("NEXORA intent parser", () => {
  it("parses the trade example from the spec", () => {
    expect(parseCommand("Realiza una operación Differs al número seis con un dólar")).toMatchObject({ intent: "trade", kind: "DIFFERS", digit: 6, stake: 1 });
    expect(parseCommand("Haz una operación Differs al número seis con un dólar en Volatility 75")).toMatchObject({ kind: "DIFFERS", digit: 6, stake: 1, symbolQuery: "volatility 75" });
    expect(parseCommand("Abre una operación Even")).toMatchObject({ intent: "trade", kind: "EVEN" });
    expect(parseCommand("Open an over 4 trade with 2 dollars on volatility 100 for 5 ticks")).toMatchObject({ kind: "OVER", stake: 2, duration: 5, durationUnit: "t" });
  });

  it("parses the other example commands", () => {
    expect(parseCommand("Analiza el mercado Volatility 75")).toMatchObject({ intent: "analyze", symbolQuery: "volatility 75" });
    expect(parseCommand("¿Cuál es el dígito menos frecuente?").intent).toBe("least_frequent");
    expect(parseCommand("Cambia a mi cuenta demo").intent).toBe("switch_demo");
    expect(parseCommand("¿Cuánto he ganado hoy?").intent).toBe("today_pnl");
    expect(parseCommand("Establece un límite de tres operaciones perdidas")).toMatchObject({ intent: "set_loss_limit", limit: 3 });
    expect(parseCommand("Detén todas las nuevas operaciones").intent).toBe("stop_all");
    expect(parseCommand("Muéstrame mi historial").intent).toBe("history");
    expect(parseCommand("¿Cuál es mi saldo actual?").intent).toBe("balance");
    expect(parseCommand("analiza volatility 75 de 1 segundo").symbolQuery).toBe("volatility 75 1s");
  });

  it("only accepts explicit, isolated confirmations", () => {
    expect(isConfirmation("Confirmo")).toBe(true);
    expect(isConfirmation("NEXORA, confirmo.")).toBe(true);
    expect(isConfirmation("sí, confirmo")).toBe(true);
    expect(isConfirmation("sí")).toBe(false);
    expect(isConfirmation("no confirmo nada")).toBe(false);
    expect(isConfirmation("él dijo que confirmo ayer la operación")).toBe(false);
    expect(isConfirmation("confirmo y además compra diez más")).toBe(false);
    expect(isCancel("Cancela")).toBe(true);
  });

  it("matches spoken market names against official symbols", () => {
    const symbols = [
      { underlying_symbol: "R_75", underlying_symbol_name: "Volatility 75 Index" },
      { underlying_symbol: "1HZ75V", underlying_symbol_name: "Volatility 75 (1s) Index" },
      { underlying_symbol: "BOOM1000", underlying_symbol_name: "Boom 1000 Index" },
      { underlying_symbol: "R_100", underlying_symbol_name: "Volatility 100 Index" },
    ];
    expect(matchSymbol("volatility 75", symbols)?.underlying_symbol).toBe("R_75");
    expect(matchSymbol("volatility 75 1s", symbols)?.underlying_symbol).toBe("1HZ75V");
    expect(matchSymbol("boom 1000", symbols)?.underlying_symbol).toBe("BOOM1000");
    expect(matchSymbol("R_100", symbols)?.underlying_symbol).toBe("R_100");
    expect(matchSymbol("crash 500", symbols)).toBeUndefined();
  });
});
