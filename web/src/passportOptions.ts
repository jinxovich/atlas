import type { PassportCountry } from "./entry";
import type { SelectOption } from "./SelectField";

export function passportOptions(countries: PassportCountry[] | null, value: string, defaultLabel?: string): SelectOption[] {
  const options = defaultLabel ? [{ value: "", label: defaultLabel }] : [];
  if (value && !countries?.some(({ code }) => code === value)) {
    options.push({ value, label: value === "RU" ? "Россия" : value });
  }
  options.push(...(countries ?? []).map(({ code, name }) => ({ value: code, label: name })));
  return options;
}
