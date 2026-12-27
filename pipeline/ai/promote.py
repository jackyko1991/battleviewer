"""
Promote one generated model into the build: copies assets-src/ai/<name>/<pick>.glb to
assets-src/raw/<name>.glb and writes its content/credits.json entry for the app file.

    pixi run ai-promote tower_gate_song trellis2-s0
    pixi run assets -- --only tower_gate_song        then normalise it as usual

Licences: TRELLIS.2 (MIT) and FLUX.1-schnell (Apache 2.0) put no terms on their outputs, so a model
made from our own concept image or a public-domain reference is released CC0 like the project's
other models. Stable Fast 3D runs under the Stability AI Community Licence (free below US$1M
revenue). Tripo3D and Meshy free-tier outputs are CC BY 4.0 and must credit the service. A
reference image's own licence carries over when it is stricter (set "reference" in the catalog).
"""

import json
import os
import shutil
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
AI = os.path.join(ROOT, 'assets-src', 'ai')
RAW = os.path.join(ROOT, 'assets-src', 'raw')
CREDITS = os.path.join(ROOT, 'content', 'credits.json')
REPO = 'https://github.com/jackyko1991/battleviewer/blob/main'

TOOLS = {
    'trellis': ('Microsoft TRELLIS (MIT)', 'CC0 1.0'),
    'silicon': ('Microsoft TRELLIS.2 (MIT), run locally with trellis-silicon (MIT)', 'CC0 1.0'),
    'trellis2': ('Microsoft TRELLIS.2 (MIT)', 'CC0 1.0'),
    'sf3d': ('Stability AI Stable Fast 3D (Stability AI Community Licence)', 'CC0 1.0'),
    'tripo': ('Tripo3D (free tier)', 'CC BY 4.0'),
    'meshy': ('Meshy (free tier)', 'CC BY 4.0'),
    'modly': ('Modly (MIT, local)', 'CC0 1.0'),
}


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    name, pick = sys.argv[1], sys.argv[2].removesuffix('.glb')
    cat = json.load(open(os.path.join(AI, 'catalog.json')))
    a = next((x for x in cat['assets'] if x['name'] == name), None)
    if not a:
        sys.exit(f'{name}: not in assets-src/ai/catalog.json')
    src = os.path.join(AI, name, pick + '.glb')
    if not os.path.exists(src):
        sys.exit(f'missing {src}')
    tool = pick.split('-')[0]
    if tool not in TOOLS:
        sys.exit(f'{pick}: name the file <tool>-<anything>.glb with tool one of {", ".join(TOOLS)}')
    made_by, licence = TOOLS[tool]

    ref = a.get('reference')
    if ref:
        basis = f"reference image: {ref['source']} ({ref['license']})"
        if ref['license'] not in ('Public domain', 'CC0 1.0', 'own photo'):
            licence = ref['license']
    else:
        basis = 'concept image generated with FLUX.1-schnell (Apache 2.0) from the prompt in assets-src/ai/catalog.json'

    os.makedirs(RAW, exist_ok=True)
    shutil.copyfile(src, os.path.join(RAW, name + '.glb'))

    file = f'app/public/assets/models/{name}.glb'
    credit = {
        'file': file,
        'title': {'zh': a['title']['zh'] + '（AI 輔助模型）', 'en': a['title']['en'] + ' (AI-assisted model)'},
        'holder': (
            {'zh': 'Tripo3D', 'en': 'Tripo3D'} if tool == 'tripo'
            else {'zh': 'Meshy', 'en': 'Meshy'} if tool == 'meshy'
            else {'zh': 'BattleViewer 專案', 'en': 'BattleViewer project'}
        ),
        'source': f'{REPO}/assets-src/ai/catalog.json',
        'license': licence,
        'changes': f'Generated with {made_by} from a {basis}; normalised by pipeline/normalize_assets.py',
    }
    data = json.load(open(CREDITS))
    data['assets'] = [c for c in data['assets'] if c['file'] != file] + [credit]
    with open(CREDITS, 'w') as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
        fh.write('\n')
    print(f'{name}: {pick} -> assets-src/raw/{name}.glb ({licence}); now run: pixi run assets -- --only {name}')


if __name__ == '__main__':
    main()
