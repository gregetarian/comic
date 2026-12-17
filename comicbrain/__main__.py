"""`python -m comicbrain ...` runs the `comicbrain` command, for when its script is not on PATH."""
from .core import cli

if __name__ == "__main__":
    cli()
