# Security tests

These run with the integration tests (`pnpm test:integration`) and need the same setup as described in `../README.md`. They walk every route the API registers and check that:

- each private route refuses a caller with no token or a made-up token (the few routes that are open on purpose are listed in `OPEN`, each with the reason; a new open route fails the test until you add it there);
- a signed-in user from another organization is refused on every `/organizations/:orgId/...` route;
- signed-in GET routes given hostile query strings (quotes, SQL, null bytes, bad numbers) never answer with a server error;
- link-based public pages refuse a made-up secret, the payment webhook refuses an unsigned call, and error responses carry no stack trace.
