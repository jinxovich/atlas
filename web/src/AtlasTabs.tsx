import { CalendarDays, Earth, IdCard, Luggage } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

const tabs = [
  { view: "places", label: "Карта", Icon: Earth },
  { view: "journal", label: "Журнал", Icon: CalendarDays },
  { view: "trips", label: "Поездки", Icon: Luggage },
  { view: "entry", label: "Въезд", Icon: IdCard },
] as const;

export type AtlasView = typeof tabs[number]["view"] | "profile";

export function AtlasTabs({ view, onChange }: { view: AtlasView; onChange: (view: AtlasView) => void }) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const bar = nav.current;
    const selected = bar?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!bar || !selected) return;
    const positionIndicator = () => {
      bar.style.setProperty("--tab-offset", `${selected.offsetLeft}px`);
      bar.style.setProperty("--tab-width", `${selected.offsetWidth}px`);
    };
    positionIndicator();
    const resize = new ResizeObserver(positionIndicator);
    resize.observe(bar);
    for (const button of bar.querySelectorAll("button")) resize.observe(button);
    return () => resize.disconnect();
  }, [view]);

  return <nav className="view-switch" aria-label="Разделы атласа" ref={nav} data-current={view !== "profile"}>
    {tabs.map(({ view: tab, label, Icon }) => <button key={tab} type="button"
      aria-pressed={view === tab} onClick={() => onChange(tab)}>
      <Icon size={16} /> {label}
    </button>)}
  </nav>;
}
