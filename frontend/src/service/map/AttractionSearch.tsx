import { ArrowRight, Search } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { attractionRecommendations, errorMessage, searchAttractions } from "./api";
import type { Attraction } from "./model";
import { Suggestions, useSuggestionKeys } from "./Typeahead";

export function AttractionSearch({ name, navigationKey, onChoose }: { name: string; navigationKey: string; onChoose: (item: Attraction) => void }) {
  const [draft, setDraft] = useState<{ navigationKey: string; value: string }>();
  const [openFor, setOpenFor] = useState<string>();
  const [composingFor, setComposingFor] = useState<string>();
  const [suggestions, setSuggestions] = useState<{ key: string; items: Attraction[]; notice?: string }>();
  const id = useId();
  const query = draft?.navigationKey === navigationKey ? draft.value : name;
  const open = openFor === navigationKey;
  const composing = composingFor === navigationKey;
  const value = query.trim();
  const term = value === name ? "" : value;
  const requestKey = JSON.stringify([navigationKey, term]);
  const current = open && !composing && suggestions?.key === requestKey ? suggestions : undefined;
  const choices = current?.items ?? [];
  const notice = current?.notice;

  useEffect(() => {
    setDraft((previous) => previous?.navigationKey === navigationKey ? previous : undefined);
    setOpenFor((previous) => previous === navigationKey ? previous : undefined);
    setComposingFor((previous) => previous === navigationKey ? previous : undefined);
  }, [navigationKey]);

  useEffect(() => {
    if (!open || composing) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const load = term ? searchAttractions(term, controller.signal) : attractionRecommendations(controller.signal);
      void load.then((items) => {
        if (controller.signal.aborted) return;
        setSuggestions({ key: requestKey, items, notice: items.length ? undefined : "검색 결과가 없어요." });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setSuggestions({ key: requestKey, items: [],
          notice: errorMessage(error, "검색 제안을 불러오지 못했어요.") });
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [composing, open, requestKey, term]);

  function choose(item: Attraction) {
    setDraft(undefined);
    setOpenFor(undefined);
    setSuggestions(undefined);
    onChoose(item);
  }
  const keys = useSuggestionKeys(choices, choose);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing) return;
    if (!open) { setOpenFor(navigationKey); return; }
    if (term && choices[0]) choose(choices[0]);
  }

  return <div className="map-search" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpenFor(undefined);
  }}>
    <form role="search" onSubmit={submit}>
      <Search size={20} aria-hidden />
      <input type="search" value={query} aria-label="관광지 검색" aria-controls={open && choices.length ? id : undefined}
        placeholder="가고 싶은 관광지를 찾아보세요" autoComplete="off" maxLength={100}
        onFocus={() => setOpenFor(navigationKey)}
        onCompositionStart={() => setComposingFor(navigationKey)}
        onCompositionEnd={() => setComposingFor(undefined)}
        onChange={(event) => {
          setDraft({ navigationKey, value: event.currentTarget.value });
          setSuggestions(undefined);
          keys.reset();
          setOpenFor(navigationKey);
        }}
        onKeyDown={(event) => {
          if (composing || event.nativeEvent.isComposing) return;
          keys.keys(event);
          if (event.key === "Escape") setOpenFor(undefined);
        }} />
      <button type="submit" aria-label="관광지 검색 결과"><ArrowRight size={18} aria-hidden /></button>
    </form>
    {open && (choices.length > 0 || notice) && <div className="map-search-results">
      {choices.length > 0 && <Suggestions id={id} choices={choices} active={keys.active} keyFor={(item) => item.id} labelFor={(item) => item.name} choose={choose} />}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </div>;
}
