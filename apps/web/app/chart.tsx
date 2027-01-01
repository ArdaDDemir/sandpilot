import { contours } from "./chart-contours";

// Navigation fixes have five letters. These ones are the course of a change.
const fixes = [
  { name: "CLONE", x: 150, y: 905 },
  { name: "BUILD", x: 322, y: 640 },
  { name: "DIFFS", x: 560, y: 505 },
  { name: "MERGE", x: 728, y: 196 }
];

const ticks = Array.from({ length: 36 }, (_, index) => index * 10);

/** A sectional chart. It only decorates the pages without a dashboard. */
export function Chart() {
  return (
    <svg
      aria-hidden="true"
      className="chart"
      preserveAspectRatio="xMidYMid slice"
      viewBox="0 0 900 1000"
    >
      <g className="chart-terrain">
        {contours.map((path) => (
          <path d={path} key={path.slice(0, 24)} />
        ))}
      </g>
      <path
        className="chart-grid"
        d="M0 250H900M0 500H900M0 750H900M225 0V1000M450 0V1000M675 0V1000"
      />
      <g className="chart-airspace">
        <circle cx="322" cy="640" r="128" />
        <circle cx="322" cy="640" r="196" strokeDasharray="14 9" />
      </g>
      <g className="chart-rose" transform="translate(728 196) rotate(-8)">
        <circle r="140" />
        {ticks.map((angle) => (
          <path
            d={angle % 30 === 0 ? "M0-140V-118" : "M0-140V-129"}
            key={angle}
            transform={`rotate(${angle})`}
          />
        ))}
        <path d="M0-116l-9 20h18z" />
      </g>
      <path
        className="chart-course"
        d={`M${fixes.map(({ x, y }) => `${x} ${y}`).join("L")}`}
        pathLength="1"
      />
      {fixes.map(({ name, x, y }) => (
        <g className="chart-fix" key={name} transform={`translate(${x} ${y})`}>
          <path d="M0-13 12 8H-12z" />
          <text x="24" y="7">
            {name}
          </text>
        </g>
      ))}
    </svg>
  );
}
