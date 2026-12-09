"use client";

import { useEffect, useState } from "react";

const utcText = (iso: string) => `${iso.replace("T", " ").slice(0, 19)} UTC`;

/**
 * A timestamp in the viewer's local time zone, with the UTC time on hover. The server renders
 * UTC (it doesn't know the viewer's zone); the browser switches to local time after loading.
 */
export default function LocalTime({ iso }: { iso: string | null }) {
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    if (!iso) return;
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    setLocal(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    );
  }, [iso]);
  if (!iso) return <>—</>;
  return (
    <time dateTime={iso} title={utcText(iso)} className="local-time">
      {local ?? utcText(iso)}
    </time>
  );
}

/** The viewer's time zone name, shown once above the table. */
export function LocalZoneName() {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  return <>{zone ? `your local time (${zone})` : "UTC"}</>;
}
