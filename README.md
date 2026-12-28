# Dígito Vivo

Analizador de últimos dígitos y operativa asistida sobre la API oficial de Deriv (Options API).

La app lee ticks públicos en vivo, mide frecuencias, rachas y un backtest corto, y puede comprar contratos de dígitos cuando tú lo confirmas. No garantiza ganancias: los índices sintéticos están diseñados para ser aleatorios.

## Uso

```bash
npm install
npm run dev
```

1. Crea un App ID y un token PAT con permiso `trade` en el panel de desarrolladores de Deriv.
2. Entra con ese App ID y el token, o usa OAuth si registras la URL de retorno que muestra la pantalla de acceso.
3. Practica primero en la cuenta demo.

El token se guarda solo en tu navegador y las llamadas autenticadas van directo a Deriv.

## Qué incluye

- Análisis en vivo de Volatility e índices 1s
- Señales de Par, Impar, Over, Under, Matches y Differs
- Confirmación de demo o real, importe, martingala, una o varias operaciones
- Modo “seguir hasta ganar” con tope de pasos y stop de pérdida, o “una y reanalizar”
- Asistente en español con voz de salida y micrófono
- Interfaz adaptable a PC y teléfono
