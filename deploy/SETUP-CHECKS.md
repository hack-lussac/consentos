# Setup checks (Automation > System health)

The System health panel also shows whether the optional parts are set up: Razorpay payments (test or live keys, webhook secret), Microsoft and Google sign-in,
ClamAV virus scanning, and the server alert email (ALERT_EMAIL). They only say "Working" or "Needs setup". They never show a key or secret,
and never raise a "Problem", so they do not trigger the daily alert email.
The checks read the settings of the API server. The background worker has its own settings and is not checked here.
