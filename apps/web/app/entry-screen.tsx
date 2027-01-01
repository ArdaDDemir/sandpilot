import { BrandMark } from "./brand";
import { Chart } from "./chart";

type EntryScreenProps = {
  children: React.ReactNode;
  title: string;
};

/** The frame of every page that has no dashboard around it. */
export function EntryScreen({ children, title }: EntryScreenProps) {
  return (
    <main className="entry">
      <section className="entry-panel">
        <p className="brand">
          <BrandMark />
          Sandpilot
        </p>
        <h1>{title}</h1>
        {children}
      </section>
      <div className="entry-chart">
        <Chart />
      </div>
    </main>
  );
}
