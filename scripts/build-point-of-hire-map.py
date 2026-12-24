"""Build the small, local province SVG from the credited source GeoJSON.

Source: https://raw.githubusercontent.com/AlfianAliM/Indonesia-GeoJSON/master/provinsi.geojson
Requires shapely 2. Download the source to .dev/provinsi.source.geojson, then run:
python scripts/build-point-of-hire-map.py .dev/provinsi.source.geojson
"""

import json
import sys
from pathlib import Path
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '.dev/provinsi.source.geojson'
OUTPUT = ROOT / 'apps/web/src/features/point-of-hire/indonesia.svg'

data = json.loads(SOURCE.read_text(encoding='utf-8'))
features = data['features']
assert len(features) == 38

def xy(point):
    lon, lat = point
    return f'{(lon-94)*20:.1f},{(7-lat)*20:.1f}'

def path(geometry):
    geometry = geometry.simplify(0.035, preserve_topology=True)
    polygons = [geometry] if geometry.geom_type == 'Polygon' else geometry.geoms
    parts = []
    for polygon in polygons:
        if polygon.area < 0.0006:
            continue
        for ring in [polygon.exterior, *polygon.interiors]:
            points = list(ring.coords)
            if len(points) < 4:
                continue
            parts.append('M' + 'L'.join(map(xy, points[:-1])) + 'Z')
    return ''.join(parts)

lines = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 970 400">',
    '<!-- Source: https://github.com/AlfianAliM/Indonesia-GeoJSON/blob/master/provinsi.geojson ; data by Creasi.co / Laravel Nusa, MIT License. Simplified for this project. -->',
]
for feature in features:
    code = feature['properties']['code']
    lines.append(f'<path id="province-{code}" d="{path(shape(feature["geometry"]))}"/>')
lines.append('</svg>')
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text('\n'.join(lines) + '\n', encoding='utf-8')
print(f'{len(features)} provinces, {OUTPUT.stat().st_size} bytes')
