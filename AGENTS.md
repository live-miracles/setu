# Agent Guide

A small internal web app, sized for 500 users, 5 at a time, and 100,000 records in its largest tables (sessions, comments, requests).

- **Chrome only**, desktop and mobile, installable as a PWA. No work for other browsers unless asked.
- **Free tiers only** for every service (Vercel, Supabase): design within their quotas, storage and execution limits.
- Prefer the simple design; no new layer, infrastructure or dependency without a demonstrated need.

## Where things are

- `CONTEXT.md`: the project's terms, and which module owns each rule.
- `docs/adr/`: decisions and why. Read the ones that touch the area, and say so when you contradict one.
- `docs/security-review.md`: the security controls and the deliberate design decisions. Read it before a security review, so a documented decision is not reported as a vulnerability, and update it in the same change that alters a control or decision it describes.
- `docs/agents/issue-tracker.md`: GitHub Issues and triage labels.

## UI

- Build screens from the kit in `frontend/src/ui/` (`kit.tsx`, `form-kit.tsx`, `overlay-kit.tsx`, `icons.tsx`) and Tailwind utilities on the theme tokens in `frontend/input.css`, not bespoke CSS or a UI dependency (`docs/adr/0001-own-ui-kit.md`). Follow the pattern of similar screens.
- Use the kit's `Select` for dropdowns, never a plain `<select>` with a long list: people must be able to type to filter. Lists of 7 or more options are searchable by themselves; `showSearch` forces it for shorter ones.

## Before committing

Review the whole diff and run `npm run format:check` and `npm run lint`. The pre-commit hook formats and lints staged files, and refuses partly staged ones. A change to app logic comes with a test, and runs `npm run typecheck` and `npm test`. Check authentication, persistence, integrations, shared state and mobile or installable behaviour more broadly, and report what you could not check.

## This repository is public

- No personal data or private identifiers: names, emails, phone numbers, account, project or organization ids. Use fictional placeholders or environment variables.
- **Never put the production URL of this app (our Vercel deployment) anywhere on GitHub**: README, docs, issues, PRs, commit messages, the repository's "Website" setting, or the live-miracles.github.io project directory. It is the team's private link, and anyone who clones the repo deploys their own. Write `https://your-app.vercel.app`.
- Credentials such as `SUPABASE_ACCESS_TOKEN` never go in files, logs or issues.
