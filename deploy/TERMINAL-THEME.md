# Terminal theme and DPDP console

- **Terminal theme:** the theme button (bottom of the menu) now cycles device, light, dark, terminal. Terminal is a hacker-console look: near-black, phosphor green, monospace type, square edges, a shell-style menu (section titles as `# comments`, the current page marked with `>`). It is kept in the browser only and changes looks, never what a page does. To remove it, delete `apps/web/src/theme-terminal.css` and its import in `main.tsx`.
- **DPDP console:** a shell-style status panel at the top of the Overview, in every theme. It shows only live numbers for the organization: days left to 13 May 2027 and how much of the 18 months is used, items that need you now (with the first one), what is coming up, DPDP readiness score, websites live, privacy requests (open, late, due this week) and setup steps. Parts a person may not see (for example requests) are left out. Each number links to its page. Ctrl K opens page search.

Verified: screenshots of the Overview in terminal, dark and light themes in a real browser, unit tests for the panel (real numbers, nothing-urgent and not-scored states, after the deadline), type check, build.
Not verified: other screens in terminal theme one by one (they follow the same colour tokens), phone-size layout, screen readers.
