import { Check, ChevronDown, Search } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import "./SelectField.css";

export interface SelectOption {
  value: string;
  label: string;
}

interface Props {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  searchable?: boolean;
}

const fold = (text: string) => text.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

export function SelectField({ label, value, options, onChange, disabled, searchable }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const searchTerm = fold(query);
  const matching = searchTerm ? options.filter(({ label, value }) =>
    fold(label).includes(searchTerm) || fold(value).includes(searchTerm)) : options;
  const active = Math.max(0, matching.findIndex((option) => option.value === highlighted));
  const activeId = matching.length > 0 ? id + "-option-" + active : undefined;
  const labelId = id + "-label";
  const listId = id + "-list";

  function positionMenu() {
    if (!trigger.current || !menu.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const pageWidth = document.documentElement.clientWidth;
    const width = Math.min(pageWidth - 16, Math.max(rect.width, 160));
    const below = bottom - rect.bottom - 12;
    const above = rect.top - top - 12;
    const opensUp = below < 240 && above > below;
    const room = opensUp ? above : below;
    Object.assign(menu.current.style, {
      width: width + "px",
      left: Math.max(8, Math.min(rect.left, pageWidth - width - 8)) + "px",
      top: opensUp ? "auto" : Math.max(top + 6, rect.bottom + 5) + "px",
      bottom: opensUp ? (window.innerHeight - rect.top + 5) + "px" : "auto",
      maxHeight: Math.max(40, Math.min(room, 320)) + "px",
      transformOrigin: opensUp ? "bottom" : "top",
    });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const target = searchable && !window.matchMedia("(pointer: coarse)").matches ? search.current : list.current;
    target?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && menu.current?.contains(event.target))) positionMenu();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", positionMenu);
    viewport?.addEventListener("resize", positionMenu);
    viewport?.addEventListener("scroll", positionMenu);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", positionMenu);
      viewport?.removeEventListener("resize", positionMenu);
      viewport?.removeEventListener("scroll", positionMenu);
    };
  }, [open, searchable]);

  useLayoutEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, open, query]);

  function choose(next: string) {
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
    if (next !== value) onChange(next);
  }

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (matching[active]) choose(matching[active].value);
      return;
    }
    if (!matching.length) return;
    let next = active;
    if (event.key === "ArrowDown") next++;
    else if (event.key === "ArrowUp") next--;
    else if (!searchable && event.key === "Home") next = 0;
    else if (!searchable && event.key === "End") next = matching.length - 1;
    else return;
    event.preventDefault();
    setHighlighted(matching[Math.max(0, Math.min(next, matching.length - 1))].value);
  }

  return <div className="select-field">
    <label id={labelId} htmlFor={id}>{label}</label>
    <button id={id} ref={trigger} className="select-trigger" type="button" disabled={disabled}
      popoverTarget={id + "-menu"} aria-haspopup={searchable ? "dialog" : "listbox"}
      aria-expanded={open} aria-labelledby={labelId + " " + id + "-value"}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        if (!open) event.currentTarget.click();
      }}>
      <span id={id + "-value"}>{options.find((option) => option.value === value)?.label}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    <div id={id + "-menu"} ref={menu} className="select-menu" popover="auto"
      role={searchable ? "dialog" : undefined} aria-labelledby={searchable ? labelId : undefined}
      onBeforeToggle={(event) => {
        if (event.newState !== "open") return;
        positionMenu();
        setQuery("");
        setHighlighted(value);
      }}
      onToggle={(event) => setOpen(event.newState === "open")}
      onBlur={(event) => {
        if (event.relatedTarget && event.relatedTarget !== trigger.current
          && !event.currentTarget.contains(event.relatedTarget) && event.currentTarget.matches(":popover-open")) {
          event.currentTarget.hidePopover();
        }
      }}
      onKeyDown={navigate}>
      {searchable && <div className="select-search">
        <Search size={16} aria-hidden="true" />
        <input role="combobox" aria-label="Найти вариант" aria-autocomplete="list" aria-expanded={open}
          aria-controls={listId} aria-activedescendant={activeId} ref={search} value={query} placeholder="Поиск…"
          autoComplete="off" onChange={(event) => { setQuery(event.target.value); setHighlighted(null); }} />
      </div>}
      <ul ref={list} id={listId} className="select-options" role="listbox" tabIndex={0}
        aria-labelledby={labelId} aria-activedescendant={activeId}>
        {matching.map((option, index) => <li id={id + "-option-" + index} key={option.value} role="option"
          aria-selected={value === option.value} data-active={index === active} onClick={() => choose(option.value)}>
          <span>{option.label}</span>
          {value === option.value && <Check size={16} aria-hidden="true" />}
        </li>)}
      </ul>
      {matching.length === 0 && <p className="select-empty" role="status">Ничего не найдено</p>}
    </div>
  </div>;
}
