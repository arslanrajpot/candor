# Hosting the dashboard so it works with your Mac off

`.github/workflows/sweeps.yml` already moved the daily scan/triage/evaluation
pipeline off your Mac (see `docs/AUTOMATION.md`). This does the same for the
**web dashboard itself** — `web/`, the Next.js app you open locally at
`localhost:3300` — so you can view your pipeline, edit statuses, and trigger a
live evaluation from anywhere, with your laptop asleep or closed.

**What still needs your Mac:** nothing, for the dashboard itself. The one
thing that remains Mac-only is `websearch-discovery-sweep.sh` (see
`docs/AUTOMATION.md`'s own note on why), which is unrelated to this.

## Why Render, and the real trade-off

Verified, not assumed: [Render's Node.js hosting page](https://render.com/hosting/nodejs)
confirms a free web service needs no credit card, with
[750 free instance-hours/month](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026).
The catch: a free service
[spins down after 15 minutes of inactivity and takes about a minute to wake](https://community.render.com/t/do-web-services-on-a-free-tier-go-to-sleep-after-some-time-inactive/3303)
on the next request. For a personal dashboard you check a few times a day,
that's a reasonable trade for genuinely free.

Other free-tier options were ruled out: Railway's free tier is a one-time
trial credit, not perpetual; Fly.io now requires a card for new signups.

## Why the live "run" button uses Claude, not Gemini

The batch sweeps (`scripts/shortlist-sweep.sh` and friends) run on Gemini via
a bare API call with no tool access at all — there's nothing to sandbox. The
dashboard's "run an evaluation" button is different: it drives a real,
tool-using agent (`web/src/app/api/run/route.ts`), and `cli-fencing.mjs`
verifies sandboxing for exactly two CLIs — `claude` and `codex`. Everything
else, including `gemini`, runs **unfenced**.

Gemini CLI specifically was tested and ruled out further: it's been
**retired since 2026-06-18**, replaced by Antigravity CLI, which authenticates
primarily via OAuth — just as impractical to run unattended on a fresh host as
Claude or Codex normally would be.

Claude Code turns out to have exactly the mechanism this needs:
`claude setup-token` issues a long-lived (~1 year) token tied to your
existing Pro/Max subscription — not metered API billing — meant for exactly
this (CI machines, headless servers). Verified locally: `claude -p` runs
cleanly in a brand-new, never-seen directory with no interactive trust
prompt, unlike `gemini -p`.

## One-time setup

### 1. Generate your Claude subscription token

On your own Mac, in a terminal:

```bash
claude setup-token
```

This opens a browser to confirm you're signed in to your Pro/Max account,
then prints a long-lived token. **Copy it somewhere safe for the next step —
never paste it into this chat.** It's valid for about a year; put a reminder
on your calendar to regenerate it before then (`claude setup-token` again).

### 2. Create the Render account and connect this repo

1. Go to [render.com](https://render.com) and sign up (no card needed for the
   free tier).
2. **New** → **Blueprint** → connect your GitHub account → pick your `candor`
   fork.
3. Render reads `render.yaml` at the repo root and proposes one service,
   `career-ops-dashboard`. Review it, then click through — it will ask you to
   fill in each `sync: false` variable before the first deploy:

   | Variable | Where it comes from |
   |---|---|
   | `CANDOR_DATA_PAT` | The same fine-grained PAT you created for GitHub Actions (`docs/AUTOMATION.md`'s GitHub Actions section) — Contents: Read and write, scoped to `candor-data` only. Reuse it, or make a second one if you'd rather keep the two consumers separate. |
   | `CLAUDE_CODE_OAUTH_TOKEN` | The token from step 1. |
   | `GEMINI_API_KEY` | Optional — only if you want Gemini selectable as a CLI for non-live-run features in the dashboard's Config screen. |
   | `CAREER_OPS_DASHBOARD_PASSWORD_HASH` / `CAREER_OPS_DASHBOARD_SESSION_SECRET` | Copy the exact values from your local `web/.env.local` to reuse the same password, or generate a fresh pair for this URL alone (same generation step you used to set up the local password gate). |
   | `CAREER_OPS_WEB_ALLOWED_HOSTS` | See step 3 — you can't fill this in correctly until the service exists. |

4. Deploy once with a placeholder for `CAREER_OPS_WEB_ALLOWED_HOSTS` (e.g.
   `placeholder.onrender.com`) just to get the service created — it won't be
   reachable yet, that's expected.

### 3. Set the real allowed-hosts value

Once the service exists, Render assigns it a hostname like
`career-ops-dashboard-xxxx.onrender.com` (shown on the service's dashboard
page). Go to **Environment** → edit `CAREER_OPS_WEB_ALLOWED_HOSTS` → set it to
that exact hostname → save, which triggers a redeploy. This single variable
does two things at once (see `web/src/lib/bind-host.mjs`): it's what makes the
server bind to all interfaces instead of just loopback, **and** it's the
Host-header allow-list the request guard checks on every request. Get it
wrong and the dashboard is either unreachable or the guard refuses real
traffic.

### 4. Verify

- Open `https://<your-service>.onrender.com` — you should hit the same
  password gate your local Tailscale-exposed dashboard uses.
- Check the service's **Logs** tab for `render-start`'s own log lines —
  confirms the candor-data clone and overlay succeeded.
- In the dashboard's Config screen, make sure **Claude Code** is the selected
  CLI before trying the live "run" button.
- Try editing one tracker status, wait for the next sync cycle (2 minutes by
  default), then check the `candor-data` repo on GitHub — the edit should show
  up as a new commit from `career-ops-render`.

## How persistence actually works here

Render's free-tier filesystem is
[confirmed ephemeral](https://render.com/docs/disks) — "Free web services
cannot" attach a persistent disk, and every local write is wiped on restart,
redeploy, or the routine sleep/wake cycle. `scripts/render-start.sh` treats
`candor-data` (the same private repo `.github/workflows/sweeps.yml` writes
to) as the only durable store:

- At boot, and again every `CANDOR_DATA_SYNC_INTERVAL` seconds (default 120),
  it pulls `candor-data` and overlays it onto the running checkout — so a
  long-lived warm instance also picks up whatever the scheduled GitHub Actions
  sweeps wrote since this container booted, not just on a cold start.
- The same cycle copies those paths back out of the checkout and pushes them
  to `candor-data`, so anything you edit through the dashboard survives the
  next restart instead of evaporating with the container.
- Both GitHub Actions and this Render service can write to `candor-data`
  independently. The push-back step pulls-and-rebases before pushing, so an
  occasional collision is handled by retrying next cycle rather than failing
  loudly — acceptable for personal-scale use, not something either writer
  needs to coordinate around.

## What's still out of scope

- `websearch-discovery-sweep.sh` stays Mac-only (unrelated to this change —
  see `docs/AUTOMATION.md`).
- The dashboard's Playwright-driven apply-flow automation (filling a real
  application form) runs on this host same as it would locally — be aware
  that's now happening on a public (password-gated) server rather than your
  own machine.
- I don't have a Render account myself and haven't deployed this live — the
  steps above are built and verified as far as I could (Dockerfile builds
  locally-equivalent tooling, `render-start.sh` logic is unit-testable
  against the same path list the other two sync mechanisms use, Claude Code's
  headless behavior is confirmed), but the first real deploy may surface
  something Render-specific I couldn't test from here. Paste me the Logs tab
  output if anything doesn't come up clean.
