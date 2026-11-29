# SurveyDraft NG — Decision Log

| Date | Decision / assumption | Rationale | Status |
|---|---|---|---|
| 2026-11-29 | Build as an installable PWA | One product for desktop and mobile in MVP | Proposed |
| 2026-11-29 | Coordinate-first drafting model | Geometry must come from numeric field coordinates | Product principle |
| 2026-11-29 | Keep raw coordinates immutable | Prevent accidental overwriting of field observations | Product principle |
| 2026-11-29 | Separate coordinate plotting from traverse adjustment | Adjustment must be explicit and auditable | Product principle |
| 2026-11-29 | Vector PDF is a core requirement | Preserve line sharpness and physical scale | Product principle |
| 2026-11-29 | Supplied plans are visual references, not universal regulatory specification | Two examples cannot define all official requirements | Pending professional validation |
| 2026-11-29 | Do not generate or imitate professional seals/signatures | Certification remains under licensed surveyor control | Product principle |
| 2026-11-29 | Start local-first, cloud sync later | Reduces MVP infrastructure and supports offline drafts | Proposed |
| 2026-11-29 | Working name: SurveyDraft NG | Project identifier during development | Confirm branding |
| 2026-11-29 | Use Cloudflare Workers + Workers Static Assets for new hosting | Serve the PWA and API from one Worker deployment; avoid starting a new Pages project | Planned; not provisioned |
| 2026-11-29 | Use D1 for structured cloud records | Relational project, coordinate, template, computation and audit metadata | Planned for cloud sync phase |
| 2026-11-29 | Use R2 for binary project files | Store private PDF exports, backups and retained source imports outside the relational database | Planned for cloud file storage |
| 2026-11-29 | Use Workers Builds connected to GitHub | Automate builds/deployments from approved pushes and enable previews | Planned |
| 2026-11-29 | Keep IndexedDB for offline-first work | Cloudflare services must not be required to edit local projects offline | Product principle |
| 2026-11-29 | Use Turnstile only where exposed endpoints need bot protection | Add protection to public forms/signup/share endpoints and validate tokens server-side | Conditional |
| 2026-11-29 | Keep Cloudflare configuration and application source at repository root | Enforce the no-subfolders repository rule | Product/development rule
