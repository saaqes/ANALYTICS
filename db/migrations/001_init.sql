-- ANALYTICS — esquema inicial
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Sesiones de la aplicación. Solo se guarda el hash SHA-256 del token de la cookie.
CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  user_agent  text,
  ip          text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- Estados OAuth2 PKCE pendientes (el code_verifier nunca sale del servidor).
CREATE TABLE oauth_states (
  state          text PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_verifier  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Token OAuth de Deriv, cifrado con AES-256-GCM.
CREATE TABLE deriv_connections (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_enc        text NOT NULL,
  token_expires_at timestamptz NOT NULL,
  scopes           text NOT NULL,
  connected_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deriv_accounts (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id   text NOT NULL,
  account_type text NOT NULL CHECK (account_type IN ('demo','real')),
  currency     text NOT NULL,
  account_group text NOT NULL DEFAULT '',
  status       text NOT NULL,
  balance      numeric(20,2),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, account_id)
);

CREATE TABLE user_settings (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  active_account_id text,
  real_trading_enabled boolean NOT NULL DEFAULT false,
  preferences       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- NEXORA Risk Shield: límites definidos por el usuario.
CREATE TABLE risk_settings (
  user_id                 uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  max_losses_per_session  integer NOT NULL DEFAULT 3 CHECK (max_losses_per_session >= 1),
  max_consecutive_losses  integer NOT NULL DEFAULT 3 CHECK (max_consecutive_losses >= 1),
  max_session_loss        numeric(20,2) NOT NULL DEFAULT 10 CHECK (max_session_loss > 0),
  profit_target           numeric(20,2) CHECK (profit_target IS NULL OR profit_target > 0),
  max_stake               numeric(20,2) NOT NULL DEFAULT 5 CHECK (max_stake > 0),
  max_open_exposure       numeric(20,2) NOT NULL DEFAULT 10 CHECK (max_open_exposure > 0),
  max_open_contracts      integer NOT NULL DEFAULT 1 CHECK (max_open_contracts >= 1),
  duplicate_window_ms     integer NOT NULL DEFAULT 3000 CHECK (duplicate_window_ms >= 0),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Sesión de riesgo: contadores por usuario y cuenta. Solo el usuario puede cerrarla.
CREATE TABLE risk_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id         text NOT NULL,
  started_at         timestamptz NOT NULL DEFAULT now(),
  ended_at           timestamptz,
  wins               integer NOT NULL DEFAULT 0,
  losses             integer NOT NULL DEFAULT 0,
  consecutive_losses integer NOT NULL DEFAULT 0,
  gross_profit       numeric(20,2) NOT NULL DEFAULT 0,
  gross_loss         numeric(20,2) NOT NULL DEFAULT 0,
  halted             boolean NOT NULL DEFAULT false,
  halt_reason        text,
  halted_at          timestamptz
);
CREATE UNIQUE INDEX risk_sessions_active_idx ON risk_sessions(user_id, account_id) WHERE ended_at IS NULL;

CREATE TABLE auto_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id  text NOT NULL,
  config      jsonb NOT NULL,
  status      text NOT NULL CHECK (status IN ('running','paused','stopped')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  stop_reason text
);
CREATE INDEX auto_runs_user_idx ON auto_runs(user_id, started_at DESC);

-- Historial verificable: todos los resultados provienen de Deriv.
CREATE TABLE trades (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id          text NOT NULL,
  account_type        text NOT NULL CHECK (account_type IN ('demo','real')),
  idempotency_key     text NOT NULL,
  method              text NOT NULL CHECK (method IN ('manual','voice','auto')),
  auto_run_id         uuid REFERENCES auto_runs(id) ON DELETE SET NULL,
  risk_session_id     uuid REFERENCES risk_sessions(id) ON DELETE SET NULL,
  symbol              text NOT NULL,
  contract_type       text NOT NULL,
  stake               numeric(20,2) NOT NULL,
  currency            text NOT NULL,
  duration            integer,
  duration_unit       text,
  barrier             text,
  contract_id         bigint,
  buy_transaction_id  bigint,
  sell_transaction_id bigint,
  payout              numeric(20,2),
  buy_price           numeric(20,2),
  sell_price          numeric(20,2),
  entry_spot          text,
  exit_spot           text,
  entry_time          timestamptz,
  exit_time           timestamptz,
  purchase_time       timestamptz,
  status              text NOT NULL CHECK (status IN ('pending','open','won','lost','sold','cancelled','failed')),
  profit              numeric(20,2),
  longcode            text,
  error_message       text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE UNIQUE INDEX trades_contract_idx ON trades(account_id, contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX trades_user_time_idx ON trades(user_id, created_at DESC);

-- Integridad: una operación liquidada no se puede modificar ni borrar desde la aplicación.
CREATE OR REPLACE FUNCTION trades_protect_settled() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('won','lost','sold','cancelled') THEN
      RAISE EXCEPTION 'Settled trades are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('won','lost','sold','cancelled','failed') THEN
    RAISE EXCEPTION 'Settled trades are immutable';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trades_protect BEFORE UPDATE OR DELETE ON trades
  FOR EACH ROW EXECUTE FUNCTION trades_protect_settled();

-- Acciones pendientes de confirmación (voz/chat). Caducan y solo se consumen una vez.
CREATE TABLE pending_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE chat_messages (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('user','assistant')),
  content    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_user_idx ON chat_messages(user_id, id DESC);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action     text NOT NULL,
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_user_idx ON audit_log(user_id, created_at DESC);
