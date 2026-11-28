const paths = {
  waves: "M2 5q2.5 2 5 0t5 0 5 0 5 0M2 12q2.5 2 5 0t5 0 5 0 5 0M2 19q2.5 2 5 0t5 0 5 0 5 0",
  back: "M20 12H4m7 7-7-7 7-7",
  forward: "M4 12h16m-7-7 7 7-7 7",
  calendar: "M4 5h16v15H4zM4 10h16M8 3v4m8-4v4M8 14h.1m4 0h.1m4 0h.1",
  check: "m4 12 5 5L20 6",
  ticket: "M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4ZM15 9v1m0 4v1",
  rail: "M6 4h12v13H6zM6 10h12M8 17l-2 4m10-4 2 4M9 14h.1m6 0h.1",
  bus: "M4 5h16v13H4zM4 12h16M7 18v2m10-2v2M8 15h.1m8 0h.1",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2",
  people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 8v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-14a3 3 0 0 1 0 6m2 2a4 4 0 0 1 3 4v2",
  warning: "M12 4 2 20h20L12 4Zm0 5v4m0 3h.1",
};

export function LightIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={paths[name]} />
  </svg>;
}
