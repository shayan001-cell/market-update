"""Assembles film.html: the dashboard styles and builders come from ../intro/intro.html (the recreated Overview),
the scenes, camera and timeline are in film_scenes.js / film_head.html here. Run:  python3 assemble.py"""
import pathlib
here = pathlib.Path(__file__).resolve().parent
src = (here.parent / "intro" / "intro.html").read_text()
def between(a, b, incl_a=True):
    i = src.index(a); j = src.index(b, i + len(a)); return src[i if incl_a else i + len(a):j]
root_css = between(":root{", "*{box-sizing")
dash_css = between("/* 12 to 35 s: the dashboard */", "#sweep{")
helpers = between("const D = window.OV", "// ---------- scene 1")
dash_js = between("// ---------- the dashboard cards, laid out like the Overview", "  // captions")
cards_js = between("function cards(t) {", "window.DUR = 40;")
head = (here / "film_head.html").read_text(); pre, scenes = (here / "film_scenes.js").read_text().split("//==SPLIT==")
html = head.replace("/*ROOT*/", root_css).replace("/*DASHCSS*/", dash_css) + "<script>\n" + helpers + pre.replace("//==PRE==", "") + dash_js + "  window.__buildCaps();\n})();\n" + scenes.replace("/*CARDS*/", cards_js) + "</script></body></html>\n"
(here / "film.html").write_text(html); print("film.html", len(html))
