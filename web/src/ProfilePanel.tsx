import { AlertCircle, Check, LoaderCircle, LogOut } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import type { PassportCountry } from "./entry";
import { PassportOptions } from "./PassportOptions";

interface Profile {
  display_name: string | null;
  home_city: string | null;
  travel_preferences: string | null;
  passport_country: string | null;
}

interface Props {
  username: string;
  signingOut: boolean;
  notice: string;
  onSignOut: () => void;
  passportCountries: PassportCountry[] | null;
  passportError: string;
  onRetryPassports: () => void;
  showError: (error: unknown, display: (message: string) => void) => void;
}

export function ProfilePanel({ username, signingOut, notice, onSignOut, showError, passportCountries, passportError, onRetryPassports }: Props) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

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
      setProfile(await api<Profile>("/profile", { method: "PUT", body: JSON.stringify(profile) }));
      setSaved(true);
    } catch (failure) {
      showError(failure, setError);
    } finally {
      setSaving(false);
    }
  }

  function change(field: keyof Profile, value: string) {
    setSaved(false);
    setProfile((current) => current && ({ ...current, [field]: value }));
  }

  return <>
    <div className="panel-head profile-head">
      <h1>Профиль</h1>
      <p className="profile-login">{username}</p>
    </div>
    <div className="browse profile-body">
      {profile ? <form className="visit-form profile-form" onSubmit={save}>
        <p className="profile-note">Trip Supporter учитывает эти данные, когда планирует поездку.</p>
        <label>Как к тебе обращаться
          <input value={profile.display_name ?? ""} maxLength={80} disabled={saving} onChange={(event) => change("display_name", event.target.value)} />
        </label>
        <label>Город вылета
          <input value={profile.home_city ?? ""} maxLength={120} disabled={saving} placeholder="Например, Казань" onChange={(event) => change("home_city", event.target.value)} />
        </label>
        <label>Страна паспорта
          <select value={profile.passport_country ?? ""} disabled={saving || !passportCountries}
            onChange={(event) => change("passport_country", event.target.value)}>
            <option value="">Не указана</option>
            <PassportOptions countries={passportCountries} value={profile.passport_country ?? ""} />
          </select>
        </label>
        {passportError && <div>
          <p className="notice" role="alert">{passportError}</p>
          <button type="button" className="light-button" onClick={onRetryPassports}>Загрузить страны</button>
        </div>}
        <label>Предпочтения в поездках
          <textarea value={profile.travel_preferences ?? ""} maxLength={1000} rows={4} disabled={saving}
            placeholder="Например, люблю пешие маршруты и предпочитаю прямые перелёты"
            onChange={(event) => change("travel_preferences", event.target.value)} />
        </label>
        {error && <p className="notice" role="alert"><AlertCircle size={16} /> {error}</p>}
        <div className="profile-actions">
          <button type="submit" className="primary" disabled={saving}>
            {saving ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />} Сохранить
          </button>
          {saved && <span className="profile-saved" role="status">Профиль сохранён</span>}
        </div>
      </form> : error ? <div>
        <p className="notice" role="alert"><AlertCircle size={16} /> {error}</p>
        <button type="button" className="light-button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
      </div> : <p className="empty" role="status">Загружаю профиль…</p>}
      <div className="profile-session">
        {notice && <p className="notice" role="alert"><AlertCircle size={16} /> {notice}</p>}
        <button type="button" className="light-button" disabled={signingOut || saving} onClick={onSignOut}>
          <LogOut size={17} /> Выйти из аккаунта
        </button>
      </div>
    </div>
  </>;
}
