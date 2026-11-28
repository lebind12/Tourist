import { useState, type KeyboardEvent } from "react";

export function useSuggestionKeys<T>(options: readonly T[], choose: (value: T) => void) {
  const [active, setActive] = useState(-1);
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (!options.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = active < 0 ? (event.key === "ArrowDown" ? 0 : options.length - 1)
        : (active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      setActive(next);
    }
    if (event.key === "Enter" && options[active]) { event.preventDefault(); choose(options[active]); setActive(-1); }
    if (event.key === "Escape") setActive(-1);
  }
  return { active, keys, reset: () => setActive(-1) };
}

export function Suggestions<T>({ choices, keyFor, labelFor, choose, active, id }: {
  choices: readonly T[]; keyFor: (entry: T) => string | number; labelFor: (entry: T) => string;
  choose: (entry: T) => void; active: number; id: string;
}) {
  return <ul className="map-options" id={id} aria-label="검색 제안">
    {choices.map((entry, index) => <li key={keyFor(entry)}>
      <button type="button" data-active={active === index} aria-current={active === index}
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose(entry)}>{labelFor(entry)}</button>
    </li>)}
  </ul>;
}
