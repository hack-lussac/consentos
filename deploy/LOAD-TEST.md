# Load test

`scripts/load-test.mjs` sends many requests at once to see how ANTIMORA copes and how fast it answers. It needs only Node 20 or newer. It installs nothing.

## Run it

Use a **test copy** (your own computer, or a staging site), never customer data you care about. The signed-in part only reads, but it still adds load.

```
LOAD_EMAIL=you@example.com LOAD_PASSWORD='your-password' \
  node scripts/load-test.mjs --api http://localhost:4100 --org <organization id> --site <website public key> --seconds 10 --concurrency 20
```

- `--api` is the API address. `--org` is the organization id (it is in the address of any page: `/o/<id>/…`).
- `--site` is the website's public key (starts with `cos_pk`), found on the website's page. Leave it out to skip the public part.
- `--seconds` is how long each part runs. `--concurrency` is how many requests are in flight at once.
- Give the password in the command only on your own computer. The script never saves it.
- Do not point it at a live production site during business hours. If your host limits sign-ins, use a staging copy.

## Read the result

Part 1 is what your visitors' browsers ask for on every page view (banner settings and the cookie list). Part 2 is a mix of signed-in pages.

- **per s** is requests answered each second. Higher is better.
- **p50** is the typical answer time; **p95** is the slowest 1 in 20; **p99** the slowest 1 in 100. Look at p95 first.
- **errors** should be 0.0%. The script exits with an error if more than 1% of calls fail, so you can run it from an automated check.

A good result for a small plan: public calls under 100 ms at p95, signed-in pages under 1 second at p95, no errors. If numbers get worse as you raise `--concurrency`, that is the point where the server (or the database plan) is the limit. Try a bigger plan, or lower the number.

## What was measured

On a small two-core test machine that was also running the database and the load generator, with 20 requests at once:

| | before tuning | after tuning |
|---|---|---|
| Banner settings, requests per second | about 133 | about 1,040 |
| Banner settings, typical answer (p50) | 77 ms | 7 ms |
| Cookie list, requests per second | about 124 | about 1,050 |
| Failed requests | 0 of 3,949 | 0 of 22,073 |

The tuning is a cache of a few seconds on the public banner calls (which website a key belongs to, its settings and its cookie list). A change to a website or its settings reaches visitors within about 10 seconds. A key that does not exist is never cached.

Your host will give different numbers. Treat these as a before-and-after comparison, not a promise.
