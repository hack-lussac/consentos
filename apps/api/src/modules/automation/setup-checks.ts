export interface SetupCheck { key: string; label: string; level: "OK" | "WARN"; text: string }
type Env = Readonly<Record<string, string | undefined>>;
const has = (v: string | undefined) => !!v && v.trim().length > 0;

/**
 * Whether the optional parts of the install are set up. It only looks at whether a setting is present (and, for payments, whether the keys are
 * test or live), never at the value, and it never returns a key. Never a problem, only "needs setup", so nothing here wakes anyone at night.
 */
export function setupChecksOf(env: Env): SetupCheck[] {
  const out: SetupCheck[] = [];
  const add = (key: string, label: string, level: SetupCheck["level"], text: string) => out.push({ key, label, level, text });

  const id = env.RAZORPAY_KEY_ID?.trim() ?? "";
  if (!id || !has(env.RAZORPAY_KEY_SECRET)) add("payments", "Payments (Razorpay)", "WARN", "Not set up. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to take payments.");
  else if (!has(env.RAZORPAY_WEBHOOK_SECRET)) add("payments", "Payments (Razorpay)", "WARN", "Keys are set, but RAZORPAY_WEBHOOK_SECRET is missing, so a paid plan will not switch on by itself.");
  else if (id.startsWith("rzp_test_")) add("payments", "Payments (Razorpay)", "WARN", "Set up with test keys: no real money moves. Switch the key id, secret and webhook secret to live keys to go live.");
  else add("payments", "Payments (Razorpay)", "OK", "Live keys and the webhook secret are set.");

  for (const [k, name] of [["MICROSOFT", "Microsoft"], ["GOOGLE", "Google"]] as const) {
    const cid = has(env[`OIDC_${k}_CLIENT_ID`]); const sec = has(env[`OIDC_${k}_CLIENT_SECRET`]);
    const label = `${name} sign-in`;
    if (!cid && !sec) add(`sso-${k.toLowerCase()}`, label, "WARN", "Not set up (optional). People sign in with email and password.");
    else if (!cid || !sec) add(`sso-${k.toLowerCase()}`, label, "WARN", "Half set up: it needs both the client id and the client secret.");
    else if (k === "MICROSOFT" && !has(env.OIDC_MICROSOFT_TENANT)) add(`sso-${k.toLowerCase()}`, label, "WARN", "Needs OIDC_MICROSOFT_TENANT set to your own directory.");
    else add(`sso-${k.toLowerCase()}`, label, "OK", "Set up.");
  }

  add("antivirus", "Virus scanning", has(env.CLAMAV_HOST) ? "OK" : "WARN",
    has(env.CLAMAV_HOST) ? "ClamAV is connected, so uploaded files are scanned." : "ClamAV is not connected (optional). Uploads only get the built-in checks, which are not a virus scanner.");
  add("alerts", "Server alert email", has(env.ALERT_EMAIL) ? "OK" : "WARN",
    has(env.ALERT_EMAIL) ? "Server problems are emailed to the address you set." : "ALERT_EMAIL is not set, so server problems are only in the log.");
  return out;
}
