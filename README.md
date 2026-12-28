# Dígito Vivo

Analizador de últimos dígitos y operativa asistida sobre la API oficial de Deriv (Options API).

La app lee ticks públicos en vivo, mide frecuencias, rachas y un backtest corto, y puede comprar contratos de dígitos cuando tú lo confirmas. No garantiza ganancias: los índices sintéticos están diseñados para ser aleatorios.

## Uso

```bash
npm install
npm run dev
```

1. Pulsa **Iniciar sesión con Deriv**. La app usa el mismo flujo OAuth PKCE que el bot de Deriv: redirige a `auth.deriv.com`, recibe el código y abre la cuenta demo o real.
2. En el panel de la aplicación OAuth de Deriv, la URL de retorno tiene que ser exactamente el origen de esta app, por ejemplo `https://digito-vivo.apps.grok.bot`.
3. Practica primero en la cuenta demo. El acceso con token PAT sigue disponible como alternativa.

El token se guarda solo en tu navegador y las llamadas autenticadas van directo a Deriv.

## Qué incluye

- Análisis en vivo de Volatility e índices 1s
- Señales de Par, Impar, Over, Under, Matches y Differs
- Confirmación de demo o real, importe, martingala, una o varias operaciones
- Modo “seguir hasta ganar” con tope de pasos y stop de pérdida, o “una y reanalizar”
- Asistente en español con voz de salida y micrófono
- Interfaz adaptable a PC y teléfono
