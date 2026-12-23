# Share the choice between subdomains

Add `data-share-subdomains` to the snippet and a visitor who chooses on `www.example.com` is not asked again on `shop.example.com` or `app.example.com`:

```html
<script src="https://YOUR-API/public/v1/c/YOUR_KEY.js" data-share-subdomains></script>
```

With the npm SDK, pass `shareAcrossSubdomains: true` to `init`.

- The choice is kept in one first-party cookie, `consentos_shared`, set on the parent domain for one year, next to the normal copy in the browser. It holds the visitor's category choices and a random visitor reference, nothing else.
- If the visitor changes the choice on one subdomain, the newest choice wins everywhere. A withdrawal on one subdomain holds on the others.
- Add every subdomain to the website's allowed origins in ANTIMORA, because each one records the choice itself.
- It covers subdomains of one domain only. `example.com` and `example.org` are different sites and browsers do not allow sharing between them, so the visitor is asked once on each.
- It is off by default.
