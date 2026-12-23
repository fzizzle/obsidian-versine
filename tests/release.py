"""Check the deliverable archives, including hidden vault configuration."""
from pathlib import Path
from zipfile import ZipFile
import json
import re

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'manifest.json').read_text())['version']
demo = 'Versine Demo/'
with (ZipFile(root / 'dist' / f'interactive-svg-{version}.zip') as runtime,
      ZipFile(root / 'dist' / 'Versine Demo.zip') as archive):
    assert runtime.testzip() is None and archive.testzip() is None
    files = {'interactive-svg/' + name for name in ('manifest.json','main.js','styles.css')}
    assert set(runtime.namelist()) == files
    for name in files:
        assert runtime.read(name) == archive.read(demo + '.obsidian/plugins/' + name)
        assert runtime.read(name) == (root / Path(name).name).read_bytes()
    assert json.loads(archive.read(demo + '.obsidian/community-plugins.json')) == ['interactive-svg']
    note = archive.read(demo + 'Start here.md').decode()
    embeds = re.findall(r'!\[\[(.*?)\]\]', note)
    assert len(embeds) == 5
    for embed in embeds:
        assert demo + embed in archive.namelist()
print('Both archives verified with matching runtime files and five local examples')
