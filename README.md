# GSSC IT Club — Main Website

The public landing page for the club: a single scrolling page covering About,
What We Do, Why Join, FAQ, and Contact — meant to be the front door at
**gssc-it-club.stuckstudio.com**, separate from the registration form at
**gssc-it-club-reg.stuckstudio.com**.

Pure static HTML/CSS/JS — no backend, no database, no build step. Every
"Join the Club" button links out to the registration form.

## Project structure

```
├── index.html            The entire page (nav, hero, all sections, footer)
├── css/
│   ├── style.css          Design tokens, typography, buttons, shared bits
│   └── sections.css        Section-by-section layout (hero, marquee, etc.)
├── js/
│   └── main.js              Nav state, mobile menu, scroll-reveal, FAQ, magnetic buttons
├── assets/                 Logo + full favicon set (shared with the reg form)
├── manifest.webmanifest
├── wrangler.toml
└── package.json
```

## Deploy to Cloudflare Pages

### Option A — Wrangler CLI

```bash
npm install
npx wrangler login
npm run deploy
```

### Option B — Connect a GitHub repo

1. Push this project to its own GitHub repository (keep it separate from the
   registration form's repo, since they're two different Pages projects on
   two different subdomains).
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to
   Git** → select the repo.
3. Build settings:
   - Build command: *(leave empty)*
   - Build output directory: `/` (the repo root — there's no `public`
     subfolder here, everything is static at the top level)
4. Deploy.

## Pointing the domain

In the Pages project → **Custom domains**, add `gssc-it-club.stuckstudio.com`
and follow Cloudflare's DNS instructions (it'll ask you to add a CNAME record
if `stuckstudio.com`'s DNS isn't already on Cloudflare, or it'll do it
automatically if it is).

## Customizing later

- **Team section**: intentionally left out for now per your call. When
  you're ready to add one, it slots in well right after the "Why Join"
  section (`id="why"`) — a grid of member cards would match the existing
  editorial grid style used in "What We Do."
- **FAQ**: the four questions currently there are deliberately conservative
  (no invented fees, schedules, or policies). Edit the answers in
  `index.html` under `id="faq"` once those specifics are decided.
- **Colors**: `css/style.css`, the `:root` block at the top — same palette
  system as the registration form for brand consistency.
- **Copy**: everything is plain text in `index.html`, no templating —
  find and edit directly.
- **Facebook / email links**: search `index.html` for
  `gsscitclub@stuckstudio.com` and the Facebook URL if either ever changes.


---

## Unified platform foundation

The new application is being developed in the isolated `platform/` workspace using React Router, TypeScript, Cloudflare Workers, and D1.

This is deliberately separate from the root static website during the foundation phase:

- The root `index.html`, `css/`, `js/`, root `package.json`, and root `wrangler.toml` continue to describe the existing Cloudflare Pages website.
- The new Worker application and its local-only D1 schema live under `platform/`.
- The separate registration repository and its production database remain untouched.
- Do not run the root Pages deployment command to deploy the new platform.
- A remote preview will only be enabled after a dedicated non-production D1 database and Cloudflare access are verified.

See [platform/README.md](./platform/README.md) for local setup and [docs/ROADMAP.md](./docs/ROADMAP.md) for the phased delivery plan.
