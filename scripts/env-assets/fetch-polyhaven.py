"""Descarrega os modelos originais (glTF 1k) usados no cenário, a partir da API da
Poly Haven (todos CC0). Só lê ficheiros: nada do que é descarregado é executado.

uso: python3 -I fetch-polyhaven.py <pasta vazia de destino>
"""
import json
import os
import sys
import urllib.request

ASSETS = [
    'island_tree_01', 'island_tree_02', 'fir_sapling_medium',
    'boulder_01', 'rock_07', 'rock_moss_set_01', 'rock_moss_set_02',
]
UA = {'User-Agent': 'asset-fetch/1.0'}


def get(url, path=None):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req) as r:
        if path is None:
            return r.read()
        with open(path, 'wb') as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)


def main(out_dir):
    for asset in ASSETS:
        files = json.loads(get(f'https://api.polyhaven.com/files/{asset}'))
        gl = files['gltf']['1k']['gltf']
        dest = os.path.join(out_dir, asset)
        os.makedirs(dest, exist_ok=True)
        get(gl['url'], os.path.join(dest, os.path.basename(gl['url'])))
        for rel, info in gl['include'].items():
            p = os.path.join(dest, rel)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            get(info['url'], p)
        print(asset, 'ok')


if __name__ == '__main__':
    main(sys.argv[1])
