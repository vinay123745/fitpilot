#!/usr/bin/env python3
"""Builds Calros.ai's public pages (home, privacy policy, terms, delete account) into docs/, served by the Render static site "calros-legal" (calros-legal.onrender.com).

    python3 tools/build_legal_site.py            # writes docs/
    python3 tools/build_legal_site.py --out DIR  # writes somewhere else (for a preview)

Text lives in site/pages/*.html (only the part inside <main>); the owner's name, contact email and the "last updated"
date come from site/legal.json. Change the text there, rebuild, commit and push: Render publishes docs/ from main automatically.
"""
import argparse, html, json, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
PAGES = [("index.html", "Calros.ai"), ("privacy.html", "Privacy policy"), ("terms.html", "Terms of use"), ("delete-account.html", "Delete your account")]
CSS = """:root{--bg:#F3F7F4;--ink:#14231C;--muted:#56636B;--line:#d9e3dd;--link:#0E7A55;--brand:#0F3B2C}
@media (prefers-color-scheme:dark){:root{--bg:#0F1A15;--ink:#E7EFEA;--muted:#9CA8A1;--line:#2A3A32;--link:#7FD3B1}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:680px;margin:0 auto;padding:28px 20px 64px}h1{font-size:30px;line-height:1.2;margin:8px 0 18px}h2{font-size:19px;margin:28px 0 6px}
a{color:var(--link)}nav{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px;margin-bottom:20px}nav b a{color:var(--ink);text-decoration:none}
.muted{color:var(--muted);font-size:14px}code{font-size:14px}table{border-collapse:collapse;width:100%;font-size:15px}
td,th{border-bottom:1px solid var(--line);padding:8px 6px;text-align:left;vertical-align:top}
input{background:#fff;color:#14231C;box-sizing:border-box;max-width:100%}footer{border-top:1px solid var(--line);margin-top:40px;padding-top:14px}"""

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out", default=str(ROOT / "docs")); a = ap.parse_args()
    cfg = json.loads((SITE / "legal.json").read_text(encoding="utf-8"))
    email, owner, updated = cfg.get("email", "").strip(), cfg.get("owner", "").strip(), cfg.get("updated", "").strip()
    if "@" not in email or not owner or not updated:
        sys.exit("site/legal.json needs owner, email and updated. The pages are public, so use the contact email you want shown.")
    out = pathlib.Path(a.out); out.mkdir(parents=True, exist_ok=True)
    nav = '<nav aria-label="Calros.ai"><b><a href="index.html">Calros.ai</a></b><a href="privacy.html">Privacy</a><a href="terms.html">Terms</a><a href="delete-account.html">Delete account</a><a href="index.html#contact">Contact</a></nav>'
    for name, title in PAGES:
        body = (SITE / "pages" / name).read_text(encoding="utf-8")
        for k, v in {"{{BUSINESS_EMAIL}}": html.escape(email), "{{OWNER}}": html.escape(owner), "{{BUSINESS_NAME}}": "Calros.ai", "{{UPDATED}}": html.escape(updated)}.items():
            body = body.replace(k, v)
        if "{{" in body: sys.exit(f"{name}: a {{{{…}}}} placeholder is left")
        page = (f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                f'<title>{html.escape(title)} · Calros.ai</title><meta name="description" content="Calros.ai: calorie counter, workout planner and AI fitness coach.">'
                f'<style>{CSS}</style></head><body><main>{nav}\n{body}\n<footer class="muted">Last updated {html.escape(updated)} · Calros.ai · {html.escape(owner)} · <a href="https://www.instagram.com/_calros.ai/" target="_blank" rel="noopener">Instagram @_calros.ai</a> · <a href="https://www.facebook.com/share/1KqzpuWTVo/" target="_blank" rel="noopener">Facebook</a></footer></main></body></html>\n')
        (out / name).write_text(page, encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")   # serve the files as they are
    print(f"Built {len(PAGES)} pages into {out}")

if __name__ == "__main__":
    main()
