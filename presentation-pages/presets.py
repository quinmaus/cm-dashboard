# Builds presets.json from ECMA-376 presetShapeDefinitions.xml (for example LibreOffice oox/source/drawingml/customshapes).
# Usage: python3 presets.py presetShapeDefinitions.xml presets.json
import sys, json, xml.etree.ElementTree as ET
src, out = sys.argv[1], sys.argv[2]
root = ET.parse(src).getroot()
L = lambda e: e.tag.split('}')[-1]
res = {}
for shp in root:
    d = {}
    for part in shp:
        t = L(part)
        if t in ('avLst', 'gdLst'):
            d['av' if t == 'avLst' else 'gd'] = [[g.get('name'), g.get('fmla')] for g in part]
        elif t == 'rect':
            d['rect'] = [part.get(k) for k in 'ltrb']
        elif t == 'pathLst':
            paths = []
            for p in part:
                q = {}
                for k in ('w', 'h'):
                    if p.get(k): q[k] = int(p.get(k))
                if p.get('fill') == 'none': q['nofill'] = 1
                elif p.get('fill'): q['shade'] = p.get('fill')
                if p.get('stroke') == 'false': q['nostroke'] = 1
                cmds = []
                for c in p:
                    n = L(c)
                    pts = [v for pt in c for v in (pt.get('x'), pt.get('y'))]
                    if n == 'moveTo': cmds.append(['M'] + pts)
                    elif n == 'lnTo': cmds.append(['L'] + pts)
                    elif n == 'cubicBezTo': cmds.append(['C'] + pts)
                    elif n == 'quadBezTo': cmds.append(['Q'] + pts)
                    elif n == 'arcTo': cmds.append(['A', c.get('wR'), c.get('hR'), c.get('stAng'), c.get('swAng')])
                    elif n == 'close': cmds.append(['Z'])
                q['d'] = cmds
                paths.append(q)
            d['path'] = paths
    res[L(shp)] = d
json.dump(res, open(out, 'w'), separators=(',', ':'))
print(len(res))
