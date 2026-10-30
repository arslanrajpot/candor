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
  independently, so both rebase before they push and retry. When both changed
  the same lines (say a sweep and a dashboard status edit on the same tracker
  row), the writer that is pushing keeps its version of just those lines and
  everything else from both sides is kept. If git still can't combine them,
  that writer's commits are pushed to a `rescue/render-…` or `rescue/sweep-…`
  branch in `candor-data` and syncing carries on. Nothing is dropped, but you
  merge a rescue branch by hand if one ever appears.
- **Databases are not copied as files.** The accounts database
  (`data/candor-accounts.db`) and RoleScore's are restored once at boot,
  *before* the server starts, through GitHub's API. They are then pushed every
  cycle as consistent snapshots (`scripts/sqlite-snapshot.mjs`). Copying the
  file back over the live one used to swap it out from under the server, so
  sign-ups and password changes after that point were silently lost at the
  next restart.
- Files deleted in `candor-data` are deleted on the server too. Logs, lock
  folders, temp files and SQLite side files never sync in either direction.
- On shutdown (a deploy, a restart, the idle sleep) the script pushes one
  last time before stopping the server. `render.yaml` gives it 60 seconds.
- Run only **one** Render service per `candor-data` repo. A second instance
  becomes a third writer with its own copy of the accounts database.

**Checking it:** `GET /api/ready` returns 200 once the first sync has landed
and the accounts database opens, and 503 until then. It is public, but only
reports three yes/no values. Signed in as the administrator,
`GET /api/admin/sync-status` also shows when the last sync succeeded and the
last problem, which stays visible after later successful syncs. The
script's own log is at `/data/state/render-start.log` inside the container and
in Render's **Logs** tab. It no longer lives in `data/logs`, which made
`candor-data` take a commit every two minutes.

**Scheduled scans on the hosted service.** Render's free instance has no cron
and sleeps when idle, so the jobs on the Scheduled scans page are run by the
sweeps workflow instead. Once an hour it reads `data/scheduled-jobs.json` from
`candor-data` and, only when a job is due, runs it and pushes the results. The
page shows this as "Hourly via GitHub Actions".

**Errors** are written to the server log (Render's **Logs** tab) as one JSON
line each, with the digest the error page shows. Headers, query strings and
request bodies are left out.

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

## Multi-user mode

Candor can also run as a small multi-user service: people sign up with an email
and password, each gets their own private workspace (CV, profile, pipeline,
reports, tracker), and AI runs need either the user's own Anthropic API key or
a "company plan" the administrator grants. It is off unless `CANDOR_MULTI_USER`
is set; without it everything above behaves exactly as before.

### Turning it on

Set these on the Render service (all are listed in `render.yaml`):

| Variable | What it is |
|---|---|
| `CANDOR_MULTI_USER` | `1` to enable. |
| `CANDOR_ADMIN_EMAIL` | Your email. Sign up with it and confirm it: that account is the administrator and keeps your existing data. |
| `CANDOR_SESSION_SECRET` | `openssl rand -hex 32`. Changing it signs everyone out. |
| `CANDOR_ENCRYPTION_KEY` | `openssl rand -base64 32`. Encrypts users' saved API keys; never change it afterwards. |
| `CANDOR_PUBLIC_URL` | The service's https address, used in email links. |
| `CANDOR_BREVO_API_KEY` + `CANDOR_MAIL_FROM` | Confirmation and reset emails through Brevo's API (free, 300 a day). `CANDOR_MAIL_FROM` is the sender address you verified in Brevo. **Use this on Render's free plan, which blocks SMTP.** `CANDOR_RESEND_API_KEY` works the same way. |
| `CANDOR_SMTP_USER` / `CANDOR_SMTP_PASS` | Gmail SMTP instead, for paid Render instances or other hosts. If no email is configured, or sending fails, the link is written to the server log. |
| `CANDOR_COMPANY_ANTHROPIC_API_KEY` | Optional. Pays for users on the company plan. |
| `CANDOR_DEFAULT_MONTHLY_CAP_USD` | Default monthly allowance when granting the company plan (default 10). |

The old single-password gate (`CAREER_OPS_DASHBOARD_PASSWORD_*`) is ignored while
multi-user mode is on.

The server checks these when it starts. A missing or short
`CANDOR_SESSION_SECRET`, or a `CANDOR_PUBLIC_URL` that isn't https, stops it
with a clear message in the Logs tab, because the site would be unusable.
Everything else that is missing (the encryption key, the admin email, an email
service) is logged as a warning.

Confirming an email address takes the link **and** the password chosen at
sign-up. That way, someone who registers another person's address first can
never end up owning the account: they have no access to the inbox, and the
owner's own password is the one that gets activated.

**Accounts and their data.** On the AI access page a user can change their
password, sign out on every device, download everything in their workspace as
one JSON file, and delete their account (it needs their password; the
administrator's account can't be deleted there). Sign-in limits are per
address and per account; the address is the one Cloudflare reports, not a
header the client can set. At most three confirmation or reset emails go to
one address per hour. When an email can't be sent, the link is written to the
log in full only for the administrator's address; for everyone else the token
is cut short.

### What users get

- **Everyone:** their own CV, profile, pipeline, evaluations, reports, tracker,
  follow-ups and analytics. The job-board scanners, scheduled scans, Explore,
  browser auto-apply, portals and diagnostics stay with the administrator.
- **AI runs** (evaluate, tailor CV, cover letter, assistant, CV import) need one of:
  - **their own Anthropic API key**, saved on the *AI access* page. It is checked
    with Anthropic, stored encrypted (AES-256-GCM) and billed to them. Claude.ai
    subscription tokens are refused: Anthropic's terms don't allow a third-party
    service to run on someone's subscription.
  - **the company plan**, which the administrator grants on the *Users* page with a
    monthly dollar cap. Runs go through a local proxy that adds the company key
    and meters every response; the user's agent never sees the key, and runs
    stop at the cap.

### Evaluation models (free and other providers)

On the *AI access* page anyone, the administrator included, can choose a model
for **evaluations** from an OpenAI-compatible provider: OpenRouter (whose free
models are marked), NVIDIA, Google Gemini, Groq, DeepSeek, Qwen or Kimi. The
administrator can also enter a custom https endpoint. Pick a provider, paste its
key, load its models and choose one; saving sends the model a tiny test request
to prove the key and model work. The key is stored encrypted.

Evaluations then run through `web/scripts/provider-eval.mjs`: one API call with
the evaluation rules, the CV and the profile included in the prompt, and no
tools at all. The report is saved and merged into the tracker exactly like a
Claude evaluation. These models don't browse, so reports are lighter than
Claude's, and the page tells each user where their CV is sent. Tailored CVs,
cover letters and the assistant still need Claude.

### How users are kept apart

- `careerOpsRoot()` resolves each request to the signed-in user's own folder,
  `workspaces/<id>`, which is synced to the private data repo with everything else.
  Anyone not signed in gets an empty folder, never someone's data.
- A user's AI agent runs with a clean environment (none of the server's secrets)
  and, in the hosted container, as its own Linux user: it can read the app's code
  and its own folder, and nothing else. `scripts/render-start.sh` keeps the owner's
  files and the accounts database readable by root only.
- One user run at a time (`CANDOR_MAX_CONCURRENT_USER_RUNS`, default 1), which also
  keeps a 512 MB instance alive.

**Known limit.** Process command lines are visible to every user on Linux. With one
user run at a time this only matters when the administrator's own run overlaps a
user's run: that user's agent could see the administrator's prompt (a job URL,
say). It can't read the administrator's files.

### Scale

This is built for a small number of users on a free instance. All accounts share
one server, user data lives in a git repository, and long AI runs are serialised.
For more users, move storage to a database and runs to separate workers.
