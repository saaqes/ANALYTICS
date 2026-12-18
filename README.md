# ANALYTICS

Plataforma web de análisis estadístico, inteligencia artificial y operativa sobre la **API oficial de Deriv** (Options Trading API: OAuth 2.0 + PKCE, REST `api.derivws.com` y WebSocket autenticado por OTP).

> ⚠️ El trading de derivados implica riesgo de pérdida total del importe. ANALYTICS no promete ganancias; su motor solo marca una señal como validada cuando una ventaja estadística sobrevive a datos fuera de muestra. Realiza todas las pruebas primero con una **cuenta demo**.

## Contenido

| Módulo | Dónde |
| --- | --- |
| Servidor (Next.js + WebSocket `/ws`) | `server.ts` |
| Integración Deriv: OAuth PKCE, REST, WebSocket con OTP, reconexión, re-suscripción | `src/lib/server/deriv/*` |
| Compra con idempotencia, conciliación tras desconexión | `src/lib/server/trading/service.ts`, `deriv/session.ts` |
| NEXORA Risk Shield (reglas puras + persistencia) | `src/lib/shared/risk.ts`, `src/lib/server/risk/service.ts` |
| Analizador de ticks | `src/lib/analysis/digits.ts`, `stats.ts` |
| Neural Engine (regresión logística, validación walk-forward, Bonferroni) | `src/lib/analysis/neural.ts` |
| Estrategias y backtesting | `src/lib/analysis/strategies.ts`, `backtest.ts` |
| Modo automático (Iniciar / Pausar / Detener, lotes) | `src/lib/server/auto/engine.ts` |
| NEXORA Voice (OpenAI con funciones autorizadas + intérprete determinista) | `src/lib/server/ai/*`, `src/components/VoiceAssistant.tsx` |
| Base de datos (PostgreSQL) | `db/migrations/001_init.sql` |
| Interfaz (Inicio, Operar, Analizador, Estrategias, Backtesting, Historial, Asistente IA, Ajustes) | `src/app/(app)/*` |
| Esquemas oficiales de la API de Deriv usados como referencia | `docs/deriv-api-schemas/` |

## Arquitectura

```
Navegador ──HTTPS──▶ Next.js (rutas /api, validación zod, rate limit, CSRF por Origin)
    │                     │
    └──WebSocket /ws──▶ server.ts ──▶ Hub en tiempo real (ticks, saldo, contratos, riesgo, auto)
                          │
                          ├─▶ MarketData ── wss://api.derivws.com/.../ws/public  (ticks, símbolos, contratos, histórico)
                          ├─▶ DerivUserSession (1 por usuario)
                          │      REST  GET /trading/v1/options/accounts
                          │      REST  POST /trading/v1/options/accounts/{id}/otp  → wss://.../ws/demo|real?otp=…
                          │      WS    balance · proposal · buy · proposal_open_contract · portfolio · profit_table
                          ├─▶ Risk Shield (antes de CADA compra)
                          ├─▶ AutoEngine · Neural Engine
                          └─▶ PostgreSQL (usuarios, tokens cifrados, operaciones, auditoría)
```

- El **token OAuth de Deriv** se intercambia en el servidor, se guarda cifrado con AES-256-GCM y **nunca llega al navegador**. El `code_verifier` de PKCE tampoco sale del servidor.
- El navegador no habla con Deriv: recibe datos por `/ws` del propio backend.
- Saldos, resultados y precios proceden siempre de Deriv. No se usa `localStorage` para datos de trading (solo para la preferencia de tema).
- Si Deriv devuelve un error se muestra el mensaje real. Si una compra se envía pero no llega la confirmación (desconexión o timeout), la operación queda **sin confirmar**, la sesión de riesgo se **detiene** y, al reconectar, se concilia con `portfolio` y `profit_table`.
- Las operaciones liquidadas son inmutables: un *trigger* de PostgreSQL impide editarlas o borrarlas.

### ¿Por qué no hay servicio Python/FastAPI?

Todo el motor estadístico (χ², binomial exacta, Wilson, rachas, regresión logística IRLS, validación fuera de muestra) está en TypeScript puro, se ejecuta en el mismo proceso y tiene pruebas unitarias. Un servicio Python añadiría despliegue y latencia sin aportar capacidad necesaria hoy. Si más adelante se incorporan modelos pesados (p. ej. gradient boosting o redes recurrentes), `src/lib/analysis/neural.ts` es el punto de extensión natural para delegar en un servicio FastAPI.

## Requisitos

- Node.js ≥ 20.11 (probado con 22)
- PostgreSQL ≥ 14
- Una cuenta en Deriv (se crea automáticamente una cuenta demo al registrarse)
- Opcional: clave de OpenAI para conversación libre y transcripción alternativa

## Instalación local

```bash
git clone https://github.com/saaqes/ANALYTICS.git
cd ANALYTICS
npm install
cp .env.example .env
# completa ENCRYPTION_KEY (openssl rand -base64 32), DATABASE_URL y los datos de Deriv

# Base de datos (o usa: docker compose up -d db)
npm run db:migrate

npm run dev        # http://localhost:3000
```

Producción:

```bash
npm run build
npm start          # NODE_ENV=production, mismo proceso para web + WebSocket
```

## Registrar la aplicación en Deriv

1. Entra en <https://developers.deriv.com> con tu cuenta de Deriv y abre el panel de desarrollador (**Dashboard → Registered apps / Register application**).
2. Crea una aplicación **OAuth 2.0**:
   - **Redirect URI**: debe coincidir *exactamente* con `DERIV_REDIRECT_URI`.
     - Desarrollo: `http://localhost:3000/api/deriv/callback` (Deriv admite `http://localhost` solo para desarrollo).
     - Producción: `https://TU-DOMINIO/api/deriv/callback` (HTTPS obligatorio).
   - **Scopes**: marca `trade` (necesario para cuentas, OTP, cotizar y comprar). No hace falta `payment` ni `account_manage`.
3. Copia el **App ID / client_id** en `DERIV_CLIENT_ID`.
4. Reinicia la aplicación, entra en **Ajustes → Conectar con Deriv**, inicia sesión en Deriv y autoriza. Volverás a ANALYTICS con tus cuentas demo y reales listadas.

Notas de la API actual (según <https://developers.deriv.com/docs/intro/oauth/> y <https://developers.deriv.com/docs/intro/api-overview/>):

- Autorización: `https://auth.deriv.com/oauth2/auth` · Token: `https://auth.deriv.com/oauth2/token` (`grant_type=authorization_code`, `code_verifier`).
- El token (`ory_at_…`) caduca (`expires_in`) y **no hay refresh token**: cuando caduca, ANALYTICS pide volver a autorizar.
- El OTP del WebSocket dura 120 s y es de un solo uso; el cliente pide uno nuevo en cada reconexión.
- Límites de Deriv: 80 req/min en el grupo de trading (`proposal`, `buy`…), 30 req/min en `portfolio`/`profit_table`/`statement`. ANALYTICS cachea pagos cotizados para respetarlos.

## Configurar OpenAI (opcional)

1. Crea una clave en <https://platform.openai.com/api-keys> y ponla en `OPENAI_API_KEY`.
2. `OPENAI_MODEL` (por defecto `gpt-5-mini`) es el modelo con *function calling* del asistente; `OPENAI_TRANSCRIBE_MODEL` (por defecto `gpt-4o-mini-transcribe`) transcribe audio en navegadores sin Web Speech API.
3. Sin clave, NEXORA funciona en **modo comandos** con el intérprete determinista (`src/lib/shared/intent.ts`), que entiende las órdenes de ejemplo en español e inglés.

### Seguridad del asistente

- El modelo solo puede llamar funciones de una **lista blanca** (`src/lib/server/ai/tools.ts`). No puede comprar: `propose_trade` cotiza y crea una **acción pendiente** (60 s, un solo uso).
- La ejecución la decide el **servidor**, no el modelo, cuando el usuario dice o escribe exactamente «Confirmo» (frase aislada, validada por expresión regular) o pulsa **Confirmar**. Frases como «él dijo que confirmo» o «confirmo y compra diez más» no cuentan.
- El micrófono solo escucha mientras está activado y solo se procesan resultados finales; con confianza de reconocimiento < 0,6 la confirmación se rechaza.
- Toda compra pasa por el Risk Shield y por la misma función `execute()` que el modo manual.

## NEXORA Risk Shield

Reglas aplicadas en el backend antes de cada compra (`src/lib/shared/risk.ts`):

- Máximo de contratos perdidos por sesión (por defecto **3**) → la sesión se **detiene**.
- Pérdidas consecutivas, límite monetario de pérdida, objetivo opcional de ganancia.
- Importe máximo por contrato, exposición abierta máxima, contratos abiertos simultáneos.
- **Escenario pesimista**: se bloquea una entrada si, perdiendo todos los contratos abiertos más el nuevo, se superaría algún límite.
- Protección contra duplicados (ventana configurable + clave de idempotencia única en BD).
- Pausa por desconexión; bloqueo de cuentas reales salvo `ALLOW_REAL_TRADING=true` **y** activación del usuario en Ajustes.
- Los contadores **solo** se reinician cuando el usuario abre una nueva sesión desde Ajustes, y no si hay contratos abiertos o sin confirmar.
- La parada de emergencia detiene nuevas entradas y el modo automático; los contratos ya comprados se supervisan hasta su liquidación (no se garantiza poder cancelarlos).

## Neural Engine y analizador

- Analizador: último dígito (respetando decimales del mercado), frecuencias en 10/50/100/500/1.000 ticks con IC 95 % de Wilson, más/menos frecuentes, ticks desde cada dígito, par/impar, Over/Under por barrera, χ² de uniformidad, entropía, rachas (prueba de Wald–Wolfowitz), volatilidad, cambio entre mitades (χ² de homogeneidad) y anomalías con corrección de Bonferroni.
- Neural Engine: para cada contrato de dígitos entrena una **regresión logística** con características solo del pasado, la evalúa en el 30 % final (**fuera de muestra**) y calcula el acierto de las entradas que habría tomado con un IC ajustado por el número de hipótesis. Una señal es **validada** solo si el límite inferior del IC supera la probabilidad de equilibrio `importe / pago` calculada con el **pago real cotizado por Deriv** y el clasificador mejora a la probabilidad teórica (Brier). Estados: *Analizando*, *Señal en evaluación*, *Sin ventaja estadística demostrada*, *Riesgo elevado*, *Señal validada*.
- En índices sintéticos bien construidos lo esperable es **«Sin ventaja estadística demostrada»**, y en ese caso el modo automático **no opera**.

## Backtesting

Ticks históricos oficiales (`ticks_history`, paginado hasta 20.000), estrategia, capital virtual, importe, duración; métricas de rentabilidad, aciertos (IC 95 %), drawdown, pérdida máxima, rachas, comparación contra 30 simulaciones aleatorias, división dentro/fuera de muestra y **todos** los periodos (sin seleccionar los favorables). Los pagos se toman de cotizaciones reales actuales; si no hay, se usa una estimación identificada en pantalla.

## Pruebas

```bash
npm test                         # unitarias (estadística, riesgo, contratos, IA, backtest, seguridad, cliente WebSocket)
TEST_DATABASE_URL=postgres://… npm test   # + integración con PostgreSQL (aplica antes las migraciones a esa BD)
npm run typecheck
```

### Prueba manual con cuenta demo (recomendada antes de usar dinero real)

1. Conecta Deriv en **Ajustes** y selecciona la cuenta **DEMO** en la barra superior.
2. **Operar** → Volatility 75 → Importe 1 → **Even** → revisa la cotización (pago, pérdida máxima, prob. de equilibrio) → **Confirmar compra**. El contrato aparece con marcadores de entrada/salida en la gráfica y en **Historial** con su ID oficial.
3. Repite hasta perder 3 contratos: el Risk Shield debe bloquear la siguiente compra.
4. **Asistente IA** → «Haz una operación Differs al número seis con un dólar en Volatility 75» → «Confirmo».
5. Desactiva la red unos segundos: el indicador pasa a *Reconectando* y las compras quedan bloqueadas; al volver se reconecta con un OTP nuevo.

## Despliegue

### Render (recomendado)

El repositorio incluye `render.yaml` (Blueprint): crea el servicio web y la base PostgreSQL, genera `ENCRYPTION_KEY` y conecta `DATABASE_URL` automáticamente.

1. Abre **[Deploy to Render](https://render.com/deploy?repo=https://github.com/saaqes/ANALYTICS)** e inicia sesión con GitHub.
2. Render pedirá `DERIV_CLIENT_ID` (puedes dejarlo vacío al principio) y `OPENAI_API_KEY` (opcional).
3. Pulsa **Deploy Blueprint**. La primera compilación tarda unos minutos; las migraciones se aplican al arrancar.
4. Copia la URL pública (por ejemplo `https://analytics-xxxx.onrender.com`) y registra en Deriv el redirect URI `https://analytics-xxxx.onrender.com/api/deriv/callback`. `APP_URL` y `DERIV_REDIRECT_URI` se deducen de `RENDER_EXTERNAL_URL`; defínelos solo si usas un dominio propio.
5. Pon tu `DERIV_CLIENT_ID` en *Environment* del servicio y guarda (Render redepliega).

Planes: el Blueprint usa los planes gratuitos. El servicio web gratuito **se duerme tras 15 minutos sin tráfico** (corta la conexión con Deriv y pausa el modo automático) y la PostgreSQL gratuita **caduca a los 30 días**. Para uso real cambia a `starter` y `basic-256mb` en el panel o en `render.yaml`.

**Docker Compose** (app + PostgreSQL):

```bash
cp .env.example .env   # completa las variables
docker compose up -d --build
```

La imagen aplica las migraciones al arrancar. Detrás de un proxy (Nginx, Caddy, Traefik) habilita **WebSocket** en `/ws` y HTTPS. Ejemplo Nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Plataformas como Railway, Render o Fly.io funcionan con el `Dockerfile` (se necesita un proceso Node persistente; no es compatible con funciones *serverless* porque mantiene WebSockets abiertos).

**Escalado:** el estado en tiempo real (conexiones con Deriv, modo automático, rate limit) vive en memoria del proceso. Ejecuta **una sola instancia** o, para varias, añade afinidad de sesión por usuario y mueve el rate limit a Redis.

## Seguridad (resumen)

Contraseñas con scrypt · cookies `httpOnly` + `SameSite=Lax` · sesiones revocables (solo hash en BD) · comprobación de `Origin` en mutaciones y en `/ws` · validación zod · rate limiting · tokens Deriv cifrados AES-256-GCM · auditoría (`audit_log`) con redacción de secretos · idempotencia de compras · separación demo/real · cabeceras de seguridad · CSV protegido contra inyección de fórmulas.
