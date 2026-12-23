"""Bundle the runtime and a throwaway demo vault from local fixtures."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parent
fixtures = root / 'fixtures'
dist = root / 'dist'
dist.mkdir(exist_ok=True)
manifest = json.loads((root / 'manifest.json').read_text())
plugin = manifest['id']
files = ['manifest.json', 'main.js', 'styles.css']

def runtime(archive, parent=''):
    for name in files:
        archive.write(root / name, parent + plugin + '/' + name)

with ZipFile(dist / f"{plugin}-{manifest['version']}.zip", 'w', ZIP_DEFLATED) as z:
    runtime(z)

with ZipFile(dist / 'Versine Demo.zip', 'w', ZIP_DEFLATED) as z:
    prefix = 'Versine Demo/'
    runtime(z, prefix + '.obsidian/plugins/')
    z.writestr(prefix + '.obsidian/community-plugins.json', json.dumps([plugin]))
    leaf = dict(id='start', type='leaf', state=dict(type='markdown', state=dict(
        file='Start here.md', mode='preview', source=False)))
    tabs = dict(id='examples', type='tabs', children=[leaf])
    workspace = dict(main=dict(id='main', type='split', direction='vertical', children=[tabs]), active='start')
    z.writestr(prefix + '.obsidian/workspace.json', json.dumps(workspace))
    z.writestr(prefix + 'Start here.md', (root / 'example.md').read_bytes())
    for name in ['example/beam.svg', 'example/beam.html', 'one-file.svg',
                 'try/hollow-tube/hollow-tube.svg', 'try/hollow-tube/hollow-tube.html',
                 'try/section-stress/section-stress.html', 'try/mohr-facet/mohr-facet.html']:
        z.write(fixtures / name, prefix + 'Diagrams/' + Path(name).name)
