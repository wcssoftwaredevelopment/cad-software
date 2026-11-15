# Win CAD — web UI (loaded by WPF / WebView2)

| File | Purpose |
|------|---------|
| `index.html` | Page shell: login overlay, menu, command bar, tool strip, canvas, properties panel, status bar |
| `css/app.css` | Theme, layout, components (toolbar, panels, login) |
| `js/draft-app.js` | Pattern CAD logic: tools, SVG drawing, grading, export, auth hooks |
| `supabase-config.js` | Supabase URL and keys |
| `lib/jspdf.umd.min.js` | PDF export |

When running inside the desktop app, `index.html` adds class `host-desktop` on `<html>` so the in-page fake title bar is hidden — only the real Windows title bar is shown.
