import { CalendarDays, CircleAlert, Compass, Earth, IdCard, Luggage } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";

const tabs = [
  { view: "places", label: "Карта", Icon: Earth },
  { view: "journal", label: "Журнал", Icon: CalendarDays },
  { view: "trips", label: "Поездки", Icon: Luggage },
  { view: "entry", label: "Въезд", Icon: IdCard },
] as const;

export type AtlasView = typeof tabs[number]["view"] | "profile";

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Compass size={22} /></span><span>Trip Jinx</span></div>;
}

export function Notice({ children }: { children: string }) {
  return <div className="notice" role="alert"><CircleAlert size={16} /><span>{children}</span></div>;
}

export function AtlasHeader({ view, onChange, guest = false, children }: {
  view: AtlasView; onChange: (view: AtlasView) => void; guest?: boolean; children: ReactNode;
}) {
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
  }, [view, guest]);

  const visibleTabs = guest ? tabs.filter(({ view }) => view === "places" || view === "entry") : tabs;
  return <header className="topbar">
    <Brand />
    <nav className="view-switch" aria-label="Разделы атласа" ref={nav} data-current={view !== "profile"}>
      {visibleTabs.map(({ view: tab, label, Icon }) => <button key={tab} type="button"
        aria-pressed={view === tab} onClick={() => onChange(tab)}>
        <Icon size={16} /> {label}
      </button>)}
    </nav>
    <div className="account">{children}</div>
  </header>;
}
