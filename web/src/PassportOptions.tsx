import type { PassportCountry } from "./entry";

export function PassportOptions({ countries, value }: { countries: PassportCountry[] | null; value: string }) {
  return <>
    {value && !countries?.some(({ code }) => code === value) && <option value={value}>{value === "RU" ? "Россия" : value}</option>}
    {countries?.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
  </>;
}
