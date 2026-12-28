"""Draws the Arabic name as shapes. Needs: pip install uharfbuzz fonttools brotli
Run: python3 scripts/brand/wordmark.py  ->  apps/web/public/wordmark.svg"""
import io, os
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
f = TTFont(f'{ROOT}/apps/web/public/fonts/plex-arabic-700.woff2')
f.flavor = None
b = io.BytesIO(); f.save(b)
font = hb.Font(hb.Face(b.getvalue()))
buf = hb.Buffer(); buf.add_str('قصريل'); buf.guess_segment_properties(); hb.shape(font, buf)
gs, order = f.getGlyphSet(), f.getGlyphOrder()
x, body, dots, box = 0, [], [], [1e9, 1e9, -1e9, -1e9]
for i, p in zip(buf.glyph_infos, buf.glyph_positions):
    rec = DecomposingRecordingPen(gs); gs[order[i.codepoint]].draw(rec)
    contours, cur = [], []
    for op in rec.value:
        cur.append(op)
        if op[0] in ('closePath', 'endPath'): contours.append(cur); cur = []
    for c in contours:
        svg, bp = SVGPathPen(None, ntos=lambda n: str(round(n))), BoundsPen(None)
        for pen in (TransformPen(svg, (1, 0, 0, -1, x + p.x_offset, -p.y_offset)), TransformPen(bp, (1, 0, 0, -1, x + p.x_offset, -p.y_offset))):
            for name, args in c: getattr(pen, name)(*args)
        l, t, r, d = bp.bounds
        box = [min(box[0], l), min(box[1], t), max(box[2], r), max(box[3], d)]
        # the two dots of the qaf (the first letter) take the accent colour
        (dots if i.cluster == 0 and d <= -650 else body).append(svg.getCommands())
    x += p.x_advance
l, t, r, d = [round(v) for v in box]
open(f'{ROOT}/apps/web/public/wordmark.svg', 'w').write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{l} {t} {r-l} {d-t}"><path fill="currentColor" d="{"".join(body)}"/><path class="wm-dots" fill="#3b82f6" d="{"".join(dots)}"/></svg>\n')
print('dots', len(dots), 'box', r - l, d - t)
