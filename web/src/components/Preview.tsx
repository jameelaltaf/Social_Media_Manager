import { useEffect, useState } from "react";
import type { Content } from "../api";

/** Instagram-style preview of exactly what will be published: the stored media files and the publish caption. */
export function Preview({ item, showCaption = true }: { item: Content; showCaption?: boolean }) {
  const main = item.media.filter((m) => m.role !== "cover").sort((a, b) => a.position - b.position);
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [item.id, item.revision]);
  const cur = main[Math.min(i, main.length - 1)];
  const tall = item.format === "REEL" || item.format === "STORY";
  const handle = item.ig_username ?? "firasdigital_dental";
  return (
    <div className="phone">
      <div className="phone-head">
        <div className="avatar" />
        <span>{handle}</span>
        <span className="spacer" />
        <span className="chip">{item.format.toLowerCase()}</span>
      </div>
      <div className={`phone-media ${tall ? "tall" : ""}`}>
        {!cur && (
          <div className="no-media">
            No media attached yet.
            {item.format === "REEL" && item.storyboard && <div className="small" style={{ marginTop: 6 }}>A storyboard exists — render or import the video.</div>}
          </div>
        )}
        {cur && cur.mime.startsWith("video/") && (
          <video key={cur.sha256} src={cur.url} controls playsInline poster={item.media.find((m) => m.role === "cover")?.url} />
        )}
        {cur && cur.mime.startsWith("image/") && <img key={cur.sha256} src={cur.url} alt={`${item.title} — slide ${i + 1}`} />}
        {main.length > 1 && (
          <>
            <span className="car-count">{i + 1}/{main.length}</span>
            {i > 0 && <button className="car-nav l" onClick={() => setI(i - 1)} aria-label="Previous slide">‹</button>}
            {i < main.length - 1 && <button className="car-nav r" onClick={() => setI(i + 1)} aria-label="Next slide">›</button>}
          </>
        )}
      </div>
      {main.length > 1 && (
        <div className="dots">{main.map((_, k) => <span key={k} className={k === i ? "on" : ""} />)}</div>
      )}
      {showCaption && item.format !== "STORY" && (
        <div className="phone-caption">
          <b>{handle}</b> {item.publishCaption || <span className="faint">(no caption)</span>}
        </div>
      )}
    </div>
  );
}

export function Thumb({ item }: { item: Content }) {
  const m = item.media.find((x) => x.role === "cover") ?? item.media.find((x) => x.mime.startsWith("image/"));
  const v = !m && item.media.find((x) => x.mime.startsWith("video/"));
  if (m) return <img className="thumb" src={m.url} alt="" />;
  if (v) return <video className="thumb" src={v.url} muted />;
  return <div className="thumb">{item.format}</div>;
}
