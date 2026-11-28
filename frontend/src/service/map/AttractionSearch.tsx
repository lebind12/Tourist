import { ArrowRight, Search } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { attractionRecommendations, errorMessage, searchAttractions } from "./api";
import type { Attraction } from "./model";
import { Suggestions, useSuggestionKeys } from "./Typeahead";

export function AttractionSearch({ name, onChoose }: { name: string; onChoose: (item: Attraction) => void }) {
  const [query, changeQuery] = useState(name);
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Attraction[]>([]);
  const [notice, setNotice] = useState("");
  const id = useId();

  useEffect(() => { changeQuery(name); setOpen(false); setNotice(""); }, [name]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setChoices([]);
    setNotice("");
    const timer = setTimeout(() => {
      const value = query.trim();
      const load = !value || value === name ? attractionRecommendations(controller.signal) : searchAttractions(value, controller.signal);
      void load.then((items) => {
        if (controller.signal.aborted) return;
        setChoices(items);
        if (!items.length) setNotice("검색 결과가 없어요.");
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setNotice(errorMessage(error, "검색 제안을 불러오지 못했어요."));
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [name, open, query]);

  function choose(item: Attraction) {
    changeQuery(item.name);
    setOpen(false);
    setNotice("");
    onChoose(item);
  }
  const keys = useSuggestionKeys(choices, choose);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open) { setOpen(true); return; }
    if (query.trim() && query.trim() !== name && choices[0]) choose(choices[0]);
  }

  return <div className="map-search" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <form role="search" onSubmit={submit}>
      <Search size={20} aria-hidden />
      <input type="search" value={query} aria-label="관광지 검색" aria-controls={open && choices.length ? id : undefined}
        placeholder="가고 싶은 관광지를 찾아보세요" autoComplete="off" maxLength={100}
        onFocus={() => setOpen(true)} onChange={(event) => { changeQuery(event.currentTarget.value); keys.reset(); setOpen(true); }}
        onKeyDown={(event) => { keys.keys(event); if (event.key === "Escape") setOpen(false); }} />
      <button type="submit" aria-label="관광지 검색 결과"><ArrowRight size={18} aria-hidden /></button>
    </form>
    {open && (choices.length > 0 || notice) && <div className="map-search-results">
      {choices.length > 0 && <Suggestions id={id} choices={choices} active={keys.active} keyFor={(item) => item.id} labelFor={(item) => item.name} choose={choose} />}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </div>;
}
