import { AlertCircle, ArrowRight, BookOpen, Check, LoaderCircle, LogOut, Luggage } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { AccountsPanel } from "./AccountsPanel";
import { api } from "./api";
import type { PassportCountry } from "./entry";
import { passportOptions } from "./passportOptions";
import { SelectField } from "./SelectField";
import "./ProfilePanel.css";

interface Profile {
  display_name: string | null;
  home_city: string | null;
  travel_preferences: string | null;
  passport_country: string | null;
}

interface Props {
  username: string;
  canManageAccounts: boolean;
  signingOut: boolean;
  notice: string;
  onSignOut: () => void;
  onOpenJournal: () => void;
  onOpenTrips: () => void;
  passportCountries: PassportCountry[] | null;
  passportError: string;
  onRetryPassports: () => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}

export function ProfilePanel({
  username, canManageAccounts, signingOut, notice, onSignOut, onOpenJournal, onOpenTrips,
  showError, passportCountries, passportError, onRetryPassports,
}: Props) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [edits, setEdits] = useState<Partial<Profile>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const displayName = profile?.display_name || username;
  const fields = { ...profile, ...edits };

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<Profile>("/profile", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setProfile(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) showError(failure, setError);
    });
    return () => controller.abort();
  }, [retry, showError]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || saving) return;
    setError("");
    setSaved(false);
    setSaving(true);
    try {
      setProfile(await api<Profile>("/profile", { method: "PUT", body: JSON.stringify(fields) }));
      setEdits({});
      setSaved(true);
    } catch (failure) {
      showError(failure, setError);
    } finally {
      setSaving(false);
    }
  }

  function change(field: keyof Profile, value: string) {
    setSaved(false);
    setEdits((current) => ({ ...current, [field]: value }));
  }

  return <div className="profile-page">
    <header className="profile-header">
      <p className="profile-heading-label">Личный кабинет</p>
      <div className="profile-identity">
        <h1>{displayName}</h1>
        {displayName !== username && <p>@{username}</p>}
      </div>
    </header>

    <div className="profile-grid">
      <section className="profile-card profile-settings" aria-labelledby="profile-settings-title">
        <h2 id="profile-settings-title">Настройки путешествий</h2>
        <p className="profile-note">Trip Supporter учитывает эти данные при планировании поездок.</p>
        {profile ? <form className="visit-form profile-form" onSubmit={save}>
          <label>Как к тебе обращаться
            <input value={fields.display_name ?? ""} maxLength={80} disabled={saving} autoComplete="nickname"
              placeholder={username} onChange={(event) => change("display_name", event.target.value)} />
          </label>
          <div className="profile-fields">
            <label>Город вылета
              <input value={fields.home_city ?? ""} maxLength={120} disabled={saving} placeholder="Например, Казань"
                onChange={(event) => change("home_city", event.target.value)} />
            </label>
            <SelectField label="Страна паспорта" value={fields.passport_country ?? ""} searchable
              options={passportOptions(passportCountries, fields.passport_country ?? "", "Не указана")}
              disabled={saving || !passportCountries} onChange={(value) => change("passport_country", value)} />
          </div>
          {passportError && <div>
            <p className="notice" role="alert">{passportError}</p>
            <button type="button" className="light-button" onClick={onRetryPassports}>Загрузить страны</button>
          </div>}
          <label>Предпочтения в поездках
            <textarea value={fields.travel_preferences ?? ""} maxLength={1000} rows={3} disabled={saving}
              placeholder="Например, люблю пешие маршруты и прямые перелёты"
              onChange={(event) => change("travel_preferences", event.target.value)} />
          </label>
          {error && <p className="notice" role="alert"><AlertCircle size={16} /> {error}</p>}
          <div className="profile-actions">
            <button type="submit" className="primary" disabled={saving}>
              {saving ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
              {saving ? "Сохраняю…" : "Сохранить"}
            </button>
            <span className="profile-saved" role="status">{saved && "Профиль сохранён"}</span>
          </div>
        </form> : error ? <div className="profile-state">
          <p className="notice" role="alert"><AlertCircle size={16} /> {error}</p>
          <button type="button" className="light-button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
        </div> : <p className="empty profile-state" role="status">Загружаю профиль…</p>}
      </section>

      <section className="profile-card profile-shortcuts" aria-labelledby="profile-shortcuts-title">
        <h2 id="profile-shortcuts-title">Мои путешествия</h2>
        <button type="button" className="profile-shortcut" onClick={onOpenJournal}>
          <span className="profile-shortcut-icon"><BookOpen size={19} aria-hidden="true" /></span>
          <span><strong>Журнал</strong><small>Места и даты визитов</small></span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        <button type="button" className="profile-shortcut" onClick={onOpenTrips}>
          <span className="profile-shortcut-icon"><Luggage size={19} aria-hidden="true" /></span>
          <span><strong>Поездки</strong><small>Планы и маршруты</small></span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        <div className="profile-session">
          {notice && <p className="notice" role="alert"><AlertCircle size={16} /> {notice}</p>}
          <button type="button" className="light-button" disabled={signingOut || saving} onClick={onSignOut}>
            <LogOut size={17} /> {signingOut ? "Выхожу…" : "Выйти из аккаунта"}
          </button>
        </div>
      </section>
      {canManageAccounts && <AccountsPanel ownerUsername={username} showError={showError} />}
    </div>
  </div>;
}
