#!/bin/sh
# Run the committed JetBrains inspection profile over the project.
#   PYCHARM_HOME=/path/to/pycharm tools/inspect.sh
set -e
: "${PYCHARM_HOME:?set PYCHARM_HOME to your PyCharm installation}"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$PROJECT_DIR/docs/inspection"
mkdir -p "$OUT_DIR"
exec "$PYCHARM_HOME/bin/inspect.sh" "$PROJECT_DIR" \
  "$PROJECT_DIR/.idea/inspectionProfiles/Project_Default.xml" "$OUT_DIR" -v2
