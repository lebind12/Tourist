import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";
import { useState } from "react";
import { Button } from "./controls";
import { useSwipe } from "./useSwipe";

type Photo = { src: string; alt: string };

export function EmptyImage({ label = "사진 없음" }: { label?: string }) {
  return <div className="ui-empty-image"><ImageOff size={22} aria-hidden />{label}</div>;
}

export function PhotoSlider({ photos, label = "숙소 예시 사진" }: { photos: readonly Photo[]; label?: string }) {
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, photos.length - 1);
  function move(step: 1 | -1) {
    if (photos.length > 1) setSelected((index + step + photos.length) % photos.length);
  }
  const swipe = useSwipe(move);

  if (!photos.length) return <EmptyImage />;
  return <figure
    aria-label={label}
    className="ui-gallery ui-swipe-area"
    {...swipe}
    onKeyDown={(event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }
    }}
  >
    <PhotoImage key={photos[index].src} photo={photos[index]} />
    <figcaption>{label}</figcaption>
    {photos.length > 1 && <>
      <Button variant="secondary" className="ui-photo-prev" aria-label="이전 사진" onClick={() => move(-1)}>
        <ChevronLeft size={18} aria-hidden />
      </Button>
      <Button variant="secondary" className="ui-photo-next" aria-label="다음 사진" onClick={() => move(1)}>
        <ChevronRight size={18} aria-hidden />
      </Button>
      <div className="ui-photo-dots">
        {photos.map((photo, i) => <button key={`${photo.src}-${i}`} type="button"
          aria-label={`${i + 1}번째 사진`} aria-current={i === index} onClick={() => setSelected(i)} />)}
      </div>
    </>}
  </figure>;
}

function PhotoImage({ photo }: { photo: Photo }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <EmptyImage />;
  return <img src={photo.src} alt={photo.alt} draggable={false} onError={() => setFailed(true)} />;
}
