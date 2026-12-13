"""`comic` is the package's former name; it must stay a faithful alias of `comicbrain`."""
import subprocess
import sys


def test_comic_alias_shares_modules_with_comicbrain():
    code = (
        "import sys, comic, comicbrain\n"
        "import comic.render, comic.fslr\n"
        "from comic import pipeline\n"
        "assert sys.modules['comic.render'] is sys.modules['comicbrain.render']\n"
        "assert pipeline is sys.modules['comicbrain.pipeline']\n"
        "assert comic.fslr is comicbrain.fslr\n"
        "assert comic.render is comicbrain.render and callable(comic.render)\n"
        "assert comic.Comic is comicbrain.Comicbrain\n"
        "assert comic.__version__ == comicbrain.__version__\n"
    )
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
