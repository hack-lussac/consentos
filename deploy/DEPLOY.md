# Put ConsentOS online for free (Render + Vercel)

This puts a **test copy** of ConsentOS on the internet at no cost, so you can check that everything works
before paying for anything.

```
 Browser ──► Vercel (free)  ── the web app, and the address everyone uses: https://<name>.vercel.app
               │  /api/* and /public/* are passed on, with a secret header
               ▼
             Render (free)  ── one service: API + background workers + database setup
               ├─ Render Postgres (free, deleted after 30 days)
               └─ Render Key Value (free)
```

Everything goes through the Vercel address. The Render address refuses requests that did not come through
Vercel (except its health check), so nobody can get around your login limits by calling Render directly.

## What the free plans mean

| | Free limit | What you will notice |
|---|---|---|
| Render web service | Sleeps after 15 minutes with no visits; 512 MB memory | The first visit after a break takes about a minute ("ConsentOS is starting up"). Background jobs (deadlines, reminders, scheduled scans) only run while it is awake, one at a time, every 10 minutes. A browser site audit may run out of memory and restart the service. |
| Render Postgres | 1 GB, **deleted 30 days after you create it** | Fine for a test. Render emails you before it expires. |
| Render Key Value | 25 MB, nothing saved on restart | Logins survive (they are in the database); rate-limit counters reset. |
| No disk on Render free | Files in `/tmp` | Evidence files from privacy requests are lost when the service restarts. |
| Vercel Hobby | Free for personal, non-commercial use | Fine for testing. Vercel's terms allow it to use Hobby content for AI training, so use made-up data only. |
| Resend free | 100 emails a day | Until you verify your own domain, emails only go to **your own Resend sign-up address**. Register in ConsentOS with that address. |

Don't put real customers' personal data on this test copy.

## You need (all free)

- A GitHub account (your code goes in a **private** repository)
- A Render account: render.com
- A Vercel account: vercel.com (sign in with GitHub)
- A Resend account: resend.com

## Step 1. Prepare the code (on your Kali machine)

The installer (`hosting.zip`) already did this:
- added `render.yaml`, `deploy/` and `.dockerignore`
- let the API accept Render's private Redis address
- made sure `.env` and `deploy-secrets.txt` are never committed

It also created **`deploy-secrets.txt`** with two values you will paste later. Look at it with
`cat deploy-secrets.txt`. Never commit it, and never paste it in a chat.

## Step 2. Put the code on GitHub

1. On github.com: **New repository** → name `consentos` → **Private** → Create (don't add a README).
2. On Kali, in the ConsentOS folder:

```bash
cd /home/kali/Downloads/ConsentOS
git status >/dev/null 2>&1 || git init -b main
git add -A
git status --short | grep -E '(^|/)\.env|deploy-secrets' && echo "STOP: a secret file is staged" || echo "no secret files staged"
git commit -m "ConsentOS with Render and Vercel hosting"
git remote add origin https://github.com/<your-user>/consentos.git   # skip if it already exists
git push -u origin main
```

GitHub asks for a password: use a **personal access token** (GitHub → Settings → Developer settings → Tokens).

## Step 3. Resend (email)

1. Sign up at resend.com with the email address you will use to log in to ConsentOS.
2. **API Keys** → **Create API key** (permission: Sending access) → copy it (starts with `re_`).
3. Your sender address for now is `onboarding@resend.dev`.

## Step 4. Render (API, database, Redis)

1. Pick your app address now: `https://<name>.vercel.app`. Use something unique, for example
   `consentos-priya`. You will give the Vercel project the same name in step 6.
2. render.com → **New** → **Blueprint** → connect GitHub → choose your `consentos` repository → **Connect**.
3. Render reads `render.yaml` and shows **consentos-api**, **consentos-db** and **consentos-redis**, all on the
   Free plan. It asks for five values:

| Name | Value |
|---|---|
| `PUBLIC_WEB_URL` | `https://<name>.vercel.app` (from point 1, no slash at the end) |
| `ORIGIN_SECRET` | the `ORIGIN_SECRET=` value in `deploy-secrets.txt` (only the part after `=`) |
| `JWT_SIGNING_KEY` | the `JWT_SIGNING_KEY=` value in `deploy-secrets.txt` |
| `RESEND_API_KEY` | your `re_...` key |
| `EMAIL_FROM` | `onboarding@resend.dev` |

4. **Apply**. The first build takes 10 to 20 minutes (it installs a browser for the cookie scanner).
   Watch **consentos-api → Logs**. When it works you will see:
   `[prepare-database] migrations done`, then `[supervisor] API is up`.
5. Copy the service address shown at the top, for example `https://consentos-api.onrender.com`.
6. Check it: open `https://consentos-api.onrender.com/health/ready` in a browser. You should see a JSON answer
   with status `ok`. Opening any other address there shows "Use the ConsentOS app address". That is correct.

## Step 5. Point Vercel at Render (on Kali)

```bash
cd /home/kali/Downloads/ConsentOS
bash deploy/set-api-url.sh https://consentos-api.onrender.com     # your address from step 4
git add vercel.json && git commit -m "Point Vercel at Render" && git push
```

## Step 6. Vercel (the web app)

1. vercel.com → **Add New** → **Project** → import your `consentos` repository.
2. **Project Name**: exactly the `<name>` you chose in step 4 (so the address is `https://<name>.vercel.app`).
3. **Framework Preset**: Other. **Root Directory**: leave as `./`. The build settings come from `vercel.json`.
4. **Environment Variables**: add `ORIGIN_SECRET` with the same value you gave Render.
5. **Deploy**. It takes 2 to 4 minutes.
6. If Vercel gave you a different address than you planned, open Render → consentos-api → **Environment**, set
   `PUBLIC_WEB_URL` to the real Vercel address and save (Render redeploys).

## Step 7. Check that it works

Open `https://<name>.vercel.app`. If the first load says "ConsentOS is starting up", wait a minute and reload.

| Check | How | Working means |
|---|---|---|
| Sign up | Register with your Resend email address | The verification email arrives; the link opens your Vercel address |
| Log in | Log in, refresh the page | You stay logged in |
| Organization | Create one; open Start here, Dashboard, Overview | Pages load without errors |
| Website + banner | Websites → add `https://<name>.vercel.app` (or any site you control) → copy the snippet | The snippet's address starts with your Vercel address |
| Cookie scan | Cookies → scan | A result appears (a browser site audit may restart the free service; that is the memory limit) |
| Privacy request | Open the request portal, send a request to yourself | It appears in Privacy requests |
| Background jobs | Wait 10 minutes with the app open, then check Render → Logs | You see `worker round finished` |

## When something goes wrong

| What you see | Cause | Fix |
|---|---|---|
| "Use the ConsentOS app address" on the Vercel address | `ORIGIN_SECRET` differs between Vercel and Render, or Vercel was deployed before you added it | Make the two values identical, then Vercel → Deployments → Redeploy |
| "ConsentOS is starting up" for more than 3 minutes | The API keeps failing to start | Render → consentos-api → Logs; look for `Invalid configuration` and the name it gives |
| Login fails with an origin or CSRF error | `PUBLIC_WEB_URL` on Render doesn't match the address in your browser | Set it to exactly `https://<name>.vercel.app` |
| No verification email | Resend free sends only to your own sign-up address | Register with that address, or verify a domain in Resend |
| Vercel build fails at `prisma` | Prisma wants a database address during install | Vercel → Settings → Environment Variables: `DATABASE_URL` = `postgresql://build:build@localhost:5432/build`, then redeploy |
| `migrations failed` in Render logs | A migration needs something the free database lacks | Send me the lines above it |
| Everything stopped after 30 days | The free database expired | Create a new free database (start over), or move to a paid database (below) |

## When you are ready for real users (paid, about $45 a month)

In `render.yaml` change `plan: free` to: web service `1c-2g` (2 GB, $25), database `0.5c-1g` ($19), Key Value
`256mb` ($10). Add a disk to the web service (`disk: { name: data, mountPath: /var/data, sizeGB: 5 }`), and set
`WORKER_MODE=always`. Move Vercel to Pro ($20/month), because Hobby is for non-commercial use only. Verify your
own domain in Resend and set `EMAIL_FROM` to it. Then run `node scripts/go-live-check.mjs` against the
production settings and work through what it lists.
