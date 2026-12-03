import { useEffect, useRef, useState } from "react";
import { api } from "./api";

interface Photo {
  thumbnail_url: string;
  source_url: string;
  artist: string | null;
  license: string;
  license_url: string | null;
}

export function StopPhoto({ turnId, dayIndex, stopIndex, name }: {
  turnId: string;
  dayIndex: number;
  stopIndex: number;
  name: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      const path = "/assistant/turns/" + encodeURIComponent(turnId) + "/photos/" + dayIndex + "/" + stopIndex;
      api<Photo | null>(path, { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted) setPhoto(result);
      }).catch(() => undefined);
    }, { rootMargin: "140px" });
    if (anchor.current) observer.observe(anchor.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [turnId, dayIndex, stopIndex]);

  return <div ref={anchor} className="assistant-photo-slot">
    {photo && <figure className="assistant-stop-photo">
      <a href={photo.source_url} target="_blank" rel="noreferrer" aria-label={"Фото места " + name + " на Wikimedia Commons"}>
        <img src={photo.thumbnail_url} alt={name} loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setPhoto(null)} />
      </a>
      <figcaption>
        {photo.artist && <span>{photo.artist}</span>}
        {photo.license_url
          ? <a href={photo.license_url} target="_blank" rel="noreferrer">{photo.license}</a>
          : <span>{photo.license}</span>}
        <a href={photo.source_url} target="_blank" rel="noreferrer">Wikimedia Commons</a>
      </figcaption>
    </figure>}
  </div>;
}
