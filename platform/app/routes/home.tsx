import type { Route } from "./+types/home";

const modules = [
  {
    number: "01",
    title: "Identity & authority",
    description: "Individual accounts, executive authority and carefully scoped permissions.",
    status: "Planned",
  },
  {
    number: "02",
    title: "Members & workspace",
    description: "A verified member directory, team spaces, tasks and club resources.",
    status: "Planned",
  },
  {
    number: "03",
    title: "Club operations",
    description: "Attendance, applications, polls, communications and official records.",
    status: "Planned",
  },
];

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Platform foundation · GSSC IT Club" },
    {
      name: "description",
      content: "The foundation environment for the GSSC IT Club digital operations platform.",
    },
  ];
}

export default function Home() {
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="GSSC IT Club platform home">
          <span className="brand-mark">G</span>
          <span className="brand-copy">
            <strong>GSSC IT CLUB</strong>
            <small>Digital operations</small>
          </span>
        </a>
        <span className="environment-pill">
          <span className="status-dot" />
          FOUNDATION ENVIRONMENT
        </span>
      </header>

      <section className="hero">
        <p className="eyebrow">ONE CLUB · ONE OPERATING PLATFORM</p>
        <h1>
          Club operations,
          <br />
          <span>thoughtfully connected.</span>
        </h1>
        <p className="hero-copy">
          A single, dependable workspace for the people, decisions and work
          that keep the GSSC IT Club moving forward.
        </p>
        <div className="hero-actions">
          <a className="button button-primary" href="#foundation">
            Explore the foundation <span aria-hidden="true">↘</span>
          </a>
          <a
            className="text-link"
            href="https://gssc-it-club.stuckstudio.com"
            target="_blank"
            rel="noreferrer"
          >
            Visit current public website <span aria-hidden="true">↗</span>
          </a>
          <a className="text-link" href="/sign-in">
            Staff sign in
          </a>
        </div>
      </section>

      <section className="foundation" id="foundation" aria-labelledby="foundation-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">THE ROAD AHEAD</p>
            <h2 id="foundation-title">A platform built in layers.</h2>
          </div>
          <p>
            This environment is the starting point. Club accounts, member data
            and operational workflows will be introduced in later, reviewed
            phases.
          </p>
        </div>

        <div className="module-grid">
          {modules.map((module) => (
            <article className="module-card" key={module.number}>
              <div className="module-card-top">
                <span className="module-number">{module.number}</span>
                <span className="module-status">{module.status}</span>
              </div>
              <h3>{module.title}</h3>
              <p>{module.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="integrity-note" aria-label="Environment safety notice">
        <span className="integrity-icon" aria-hidden="true">✓</span>
        <div>
          <strong>Isolated development foundation</strong>
          <p>
            No member accounts, live applications or production records are
            connected to this environment. The existing public website and
            registration service remain separate and operational.
          </p>
        </div>
      </section>

      <footer className="footer">
        <span>GSSC IT Club · Digital operations platform</span>
        <span>Foundation phase · 2026</span>
      </footer>
    </main>
  );
}
