import { ArrowRight, LoaderCircle, Luggage, Map, Plane } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { api, RequestError } from "./api";
import { Notice } from "./AtlasChrome";
import { offlineStore } from "./workspace";

interface AccountSession {
  username: string;
  can_manage_accounts: boolean;
}

const Dashboard = lazy(() => import("./Dashboard"));
const GuestAtlas = lazy(() => import("./GuestAtlas"));
const SharedTripPage = lazy(() => import("./SharedTripPage"));

function Login({ onLogin, onBack }: { onLogin: (account: AccountSession) => void; onBack: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      onLogin(await api<AccountSession>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: body.get("username"), password: body.get("password") }),
      }));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="login-layout">
      <div className="login-scene" aria-hidden="true">
        <div className="login-route" />
        <Luggage className="login-motif login-luggage" />
        <Plane className="login-motif login-plane" />
      </div>
      <div className="login-card">
        <form onSubmit={submit} aria-label="Вход" aria-busy={pending}>
          <label>Логин<input name="username" autoComplete="username" required maxLength={80} /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
          {error && <Notice>{error}</Notice>}
          <button className="primary" type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="spin" size={18} /> : <ArrowRight size={18} />} Войти
          </button>
        </form>
        <div className="login-guest">
          <button className="light-button login-back" type="button" onClick={onBack}>
            <Map size={17} aria-hidden="true" /> Смотреть без аккаунта
          </button>
        </div>
      </div>
    </main>
  );
}

export function App() {
  const [account, setAccount] = useState<AccountSession | null | undefined>(undefined);
  const [showLogin, setShowLogin] = useState(false);
  const [share] = useState(() => new URLSearchParams(location.hash.slice(1)).get("trip"));
  const remember = useCallback(async (result: AccountSession | null) => {
    await offlineStore().then((store) => store.setOwner(result?.username ?? null)).catch(() => undefined);
    setAccount(result);
  }, []);
  const expired = useCallback(() => { void remember(null); }, [remember]);
  useEffect(() => {
    if (share) return;
    const controller = new AbortController();
    api<AccountSession>("/auth/session", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) void remember(result);
    }).catch((failure) => {
      if (controller.signal.aborted) return;
      if (failure instanceof RequestError && failure.status === 401) expired();
      else setAccount(null);
    });
    return () => controller.abort();
  }, [expired, remember, share]);
  const loading = <main className="boot"><LoaderCircle className="spin" aria-label="Открываю атлас" /></main>;
  if (share) return <Suspense fallback={loading}><SharedTripPage token={share} /></Suspense>;
  if (account === undefined) return loading;
  if (showLogin) return <Login onLogin={(result) => { void remember(result).then(() => setShowLogin(false)); }}
    onBack={() => setShowLogin(false)} />;
  return <Suspense fallback={loading}>
    {account ? <Dashboard username={account.username} canManageAccounts={account.can_manage_accounts}
      onExpired={expired} /> : <GuestAtlas onLogin={() => setShowLogin(true)} />}
  </Suspense>;
}
