#!/bin/sh
# Käynnistää ohjelman Macissa ja Linuxissa: sh kaynnista.sh
cd "$(dirname "$0")" || exit 1
for p in python3.13 python3.12 python3.11 python3; do
  if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then
    exec "$p" palvelin.py "$@"
  fi
done
echo "Python 3.11 tai uudempi puuttuu. Lataa se osoitteesta https://www.python.org/downloads/"
exit 1
