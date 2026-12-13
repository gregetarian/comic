"""`comic` is the former name of `comicbrain`, kept so that existing scripts keep working.

`import comic`, `from comic import pipeline` and `import comic.render` all resolve to the
`comicbrain` modules themselves, so there is one copy of every module whichever name is used.
New code should import `comicbrain`.
"""
import importlib
import importlib.abc
import importlib.util
import sys

import comicbrain
from comicbrain import *            # noqa: F401,F403
from comicbrain import __all__, __version__      # noqa: F401


class _Alias(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Serve `comic.<module>` as the already-importable `comicbrain.<module>`."""

    def find_spec(self, name, path=None, target=None):
        if name.startswith("comic."):
            return importlib.util.spec_from_loader(name, self)
        return None

    def create_module(self, spec):
        return importlib.import_module("comicbrain" + spec.name[len("comic"):])

    def exec_module(self, module):
        pass


# Modules that `comicbrain` has already loaded are registered directly, so a later
# `import comic.render` cannot rebind `comic.render` (the function) to the module.
for _name, _module in list(sys.modules.items()):
    if _name.startswith("comicbrain."):
        sys.modules["comic" + _name[len("comicbrain"):]] = _module
sys.meta_path.insert(0, _Alias())


def __getattr__(name):
    return getattr(comicbrain, name)
