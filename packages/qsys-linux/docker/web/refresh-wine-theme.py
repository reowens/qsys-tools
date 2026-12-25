"""Run the shared Aero refresh helper in the same Wine environment as Designer."""

import os
from pathlib import Path
import runpy


def main():
    recipe = runpy.run_path('/usr/local/lib/node_modules/qsys-linux/lib/qsys_linux.py')
    data = Path('/work/qsys-designer')
    wine, _ = recipe['wine_paths'](data)
    environment = recipe['environment'](data, data / 'prefix')
    os.execve(wine, [wine, '/opt/qsys-web/refresh-wine-theme.exe'], environment)


if __name__ == '__main__':
    main()
