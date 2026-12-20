#!/usr/bin/env python3
"""بطاقة خبر كلود لمجتمع نادي (1080x1350، ليل) بهوية منيب وخط ثمانية.

python3 news/render.py --title "..." --hl "كلمة" --why "..." --en "Home Screen widgets" \
    --source "claude.com" --kick "17 DEC 2026" --out public/cards/2026-12-17-01.jpg

يرفض: شرطة طويلة، كلمة مضيئة مش بالعنوان، عنوان فوق 9 كلمات، سطر why فوق 16 كلمة،
نص طالع برا مكانه، أو خط ثمانية ما حمّل. إذا رفض، قصّر النص. لا تعدّل القالب.
"""
import argparse, html, pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent
LONG_DASH = re.compile("[\u2014\u2013\u0640]{1,}")

def build(a):
    for name in ("title", "why", "en", "label"):
        if LONG_DASH.search(getattr(a, name) or ""):
            sys.exit(f"long dash in {name}: use · or a comma")
    words = a.title.split()
    if len(words) > 9:
        sys.exit(f"title too long ({len(words)} words, max 9)")
    if len(a.why.split()) > 16:
        sys.exit("why line too long (max 16 words)")
    if a.hl and a.hl not in a.title:
        sys.exit("highlight must appear verbatim in the title")
    if a.hl and (" " + a.hl + " ") not in (" " + a.title + " "):
        sys.exit("highlight must be whole words (include attached letters like ب و ل)")
    head = html.escape(a.title)
    if a.hl:
        e = html.escape(a.hl)
        head = head.replace(e, f'<span class="w">{e}</span>', 1)
    size = 96 if len(a.title) <= 26 else 84 if len(a.title) <= 40 else 72
    svg = (HERE / "claude.svg").read_text(encoding="utf-8")
    svg = re.sub(r"<title>.*?</title>", "", svg)
    t = (HERE / "card.html").read_text(encoding="utf-8")
    return (t.replace("{{size}}", str(size)).replace("{{kick}}", html.escape(a.kick.upper()))
             .replace("{{label}}", html.escape(a.label)).replace("{{claude_svg}}", svg)
             .replace("{{headline_html}}", head).replace("{{why}}", html.escape(a.why))
             .replace("{{en}}", html.escape(a.en)).replace("{{source}}", html.escape(a.source.upper())))

def render(doc, out):
    from playwright.sync_api import sync_playwright
    tmp = HERE / "_render.html"
    tmp.write_text(doc, encoding="utf-8")
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            pg = b.new_page(viewport={"width": 1080, "height": 1350})
            pg.goto(tmp.as_uri())
            pg.evaluate("document.fonts.ready")
            pg.wait_for_timeout(500)
            fonts = pg.evaluate("""() => ['900','500','400'].every(w => document.fonts.check(w+' 40px "Thmanyah Sans"', 'ك'))""")
            bad = pg.evaluate("""() => {
              const r = s => document.querySelector(s).getBoundingClientRect();
              const mid = r('.mid'), h = r('.head'), w = r('.why'), en = r('.en'), ft = r('.ft'), top = r('.top');
              const lines = Math.round(h.height / parseFloat(getComputedStyle(document.querySelector('.head')).lineHeight));
              return {overflow: h.top < mid.top - 1 || w.bottom > ft.top - 24 || mid.top < top.bottom,
                      overlap: (w.left < en.right + 24) && en.width > 0, lines};
            }""")
            pg.screenshot(path=str(out), type="jpeg" if str(out).endswith(".jpg") else "png", **({"quality": 90} if str(out).endswith(".jpg") else {}))
            b.close()
    finally:
        tmp.unlink(missing_ok=True)
    if not fonts:
        sys.exit("Thmanyah did not load: card rejected")
    if bad["overflow"] or bad["overlap"]:
        sys.exit(f"layout problem {bad}: shorten the title or the why line")
    if bad["lines"] > 3:
        sys.exit(f"headline wraps to {bad['lines']} lines (max 3): shorten it")
    print("ok", out, bad)

if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--title", required=True); a.add_argument("--hl", default="")
    a.add_argument("--why", required=True); a.add_argument("--en", default="")
    a.add_argument("--source", default="claude.com"); a.add_argument("--kick", required=True)
    a.add_argument("--label", default="خبر كلود اليوم"); a.add_argument("--out", required=True)
    args = a.parse_args()
    render(build(args), pathlib.Path(args.out).resolve())
