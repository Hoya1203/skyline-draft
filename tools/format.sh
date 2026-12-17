#!/bin/sh
# Run the JetBrains formatter with the committed project style.
#   PYCHARM_HOME=/path/to/pycharm tools/format.sh
set -e
: "${PYCHARM_HOME:?set PYCHARM_HOME to your PyCharm installation}"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
exec "$PYCHARM_HOME/bin/format.sh" "$PROJECT_DIR"
