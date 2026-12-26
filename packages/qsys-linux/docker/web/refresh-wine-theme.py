"""Clear the black border around Designer's startup dialog by refreshing Wine's Aero theme.

The refresh only corrects dialogs that are already open. The shared helper looks for one
for about 15 seconds, and on a busy host Designer needs longer than that to show it, so
wait for the dialog here before starting the helper.
"""

from pathlib import Path
import runpy
import subprocess
import sys
import time

WAIT_SECONDS = 180
HELPER = '/opt/qsys-web/refresh-wine-theme.exe'
# Designer draws a separate shadow window around an open dialog. The helper looks for it too.
SHADOW = '^ActiproWindowChromeShadow$'
REFRESHED = 'refreshed the Wine Aero theme'


def log(message):
    print(f'[qsys-web] {message}', file=sys.stderr, flush=True)


def dialog_visible():
    search = ['xdotool', 'search', '--onlyvisible', '--name', SHADOW]
    return subprocess.run(search, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def wait_for_dialog():
    deadline = time.monotonic() + WAIT_SECONDS
    while not dialog_visible():
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.5)
    return True


def main():
    recipe = runpy.run_path('/usr/local/lib/node_modules/qsys-linux/lib/qsys_linux.py')
    data = Path('/work/qsys-designer')
    wine, _ = recipe['wine_paths'](data)
    environment = recipe['environment'](data, data / 'prefix')
    if not wait_for_dialog():
        log(f'Gave up on the theme refresh: no dialog appeared within {WAIT_SECONDS} seconds.')
        return
    # The helper exits with 0 whether or not it refreshed the theme. Only its message tells.
    helper = subprocess.run([wine, HELPER], env=environment, stderr=subprocess.PIPE, text=True, errors='replace')
    sys.stderr.write(helper.stderr)
    if helper.returncode:
        sys.exit(f'[qsys-web] The theme helper stopped with status {helper.returncode}.')
    if REFRESHED not in helper.stderr:
        log('The theme was not refreshed: the dialog closed first, or the theme is not Aero.')


if __name__ == '__main__':
    main()
