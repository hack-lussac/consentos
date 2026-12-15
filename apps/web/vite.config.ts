import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser talks to ONE origin: /api is proxied to the API. This keeps the refresh cookie
// SameSite=Strict + __Host- and lets the API's Origin/CSRF checks work unchanged.
const API = process.env.API_URL ?? "http://localhost:4000";
const proxy = { "/api": { target: API, changeOrigin: false }, "/public": { target: API, changeOrigin: false } };

/**
 * Security headers for the built app (ASVS V14.4). Everything is self-hosted (fonts, QR codes as data: images),
 * so nothing external is ever allowed. The dev server omits CSP because Vite's hot reload injects inline scripts;
 * the E2E suite runs against the preview build, so this policy is exercised in a real browser.
 * Production hosting (Phase 8) must send the same headers from the CDN.
 */
export const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://checkout.razorpay.com",
    "style-src 'self'",
    "img-src 'self' data: https://cdn.razorpay.com https://checkout.razorpay.com",
    "font-src 'self'",
    "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://api.razorpay.com",
    "frame-src https://api.razorpay.com https://checkout.razorpay.com",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self \"https://api.razorpay.com\" \"https://checkout.razorpay.com\")",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 5173, strictPort: true, proxy, headers: SECURITY_HEADERS },
  build: { sourcemap: true, target: "es2022" },
});
