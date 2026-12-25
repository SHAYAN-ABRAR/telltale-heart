export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="p-4">
      <h2 className="mb-3 font-medium">{title}</h2>
      {children}
    </section>
  );
}

export type FactRow = [name: string, value: React.ReactNode];

/** Leaves out every row without a value, so nothing is shown that the file doesn't say. */
export function Facts({ rows }: { rows: FactRow[] }) {
  return (
    <dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-1.5">
      {rows
        .filter(([, value]) => value !== null && value !== undefined && value !== "")
        .map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-soft">{name}</dt>
            <dd className="figures text-xs leading-5 break-words">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
