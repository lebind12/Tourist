import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSwipe } from "./useSwipe";

type Tab = { id: string; label: ReactNode; content: ReactNode };

export function Tabs({ label, tabs }: { label: string; tabs: readonly Tab[] }) {
  const id = useId();
  const [selected, setSelected] = useState(tabs[0]?.id);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === selected));
  const swipe = useSwipe((step) => {
    const next = tabs[index + step];
    if (next) setSelected(next.id);
  });

  function onKeyDown(event: KeyboardEvent) {
    const target = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = tabs[target];
    setSelected(next.id);
    refs.current.get(next.id)?.focus();
  }

  if (!tabs.length) return null;
  return <div className="ui-tabs">
    <div role="tablist" aria-label={label} className="ui-tab-list" onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => <button
        key={tab.id}
        ref={(button) => {
          if (button) refs.current.set(tab.id, button);
          else refs.current.delete(tab.id);
        }}
        type="button"
        role="tab"
        id={`${id}-tab-${tab.id}`}
        aria-controls={`${id}-panel-${tab.id}`}
        aria-selected={i === index}
        tabIndex={i === index ? 0 : -1}
        onClick={() => setSelected(tab.id)}
      >{tab.label}</button>)}
    </div>
    {tabs.map((tab, i) => <div
      key={tab.id}
      className="ui-swipe-area"
      role="tabpanel"
      id={`${id}-panel-${tab.id}`}
      aria-labelledby={`${id}-tab-${tab.id}`}
      hidden={i !== index}
      tabIndex={0}
      {...swipe}
    >{tab.content}</div>)}
  </div>;
}
