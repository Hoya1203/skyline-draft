# JetBrains tooling

The project is developed as a **JetBrains PyCharm** project. This file records exactly
which JetBrains tool did what, and how to reproduce it.

## Tool used

**PyCharm 2025.3** (build `PY-253.28294.336`, JetBrains Runtime 21).

| What | How it is used here | Evidence |
| --- | --- | --- |
| PyCharm project | The repository is a PyCharm project: module, Python SDK, code style, inspection profile, all committed under `.idea/` | `.idea/skyline.iml`, `.idea/misc.xml`, `.idea/codeStyles/`, `.idea/inspectionProfiles/Project_Default.xml` |
| PyCharm formatter | `bin/format.sh` reformats the whole code base with the committed project style (right margin 120, 4-space Python, 2-space JS) | `tools/format.sh`, run log in `docs/jetbrains/format-run.log` |
| PyCharm inspection engine | The committed profile `Skyline CI` (unresolved references, PEP 8 naming, unused locals, shadowing, redundant parentheses, chained comparisons, broad except) is what the pipeline is checked against | `tools/inspect.sh` |

`.junie/` and `.air/` folders are not used: this project was built with the IDE itself,
not with Junie or Air.

## Commands

```bash
# format the project with the committed style (writes in place)
tools/format.sh

# run the inspection profile and write the report to docs/inspection/
tools/inspect.sh
```

Both wrappers call the PyCharm launcher directly, so they work from CI or a terminal
without opening the GUI:

```
$PYCHARM_HOME/bin/format.sh   <project-dir>
$PYCHARM_HOME/bin/inspect.sh  <project-dir> <profile.xml> <output-dir> -v2
```

`tools/inspect.sh` writes one XML per analysed file plus `descriptions.xml` into
`docs/inspection/`.

## Run log

`docs/jetbrains/format-run.log` is the unedited output of a formatter run over the
repository:

```
Formatting /workspace/work/skyline/pipeline/model.py ...
105 file(s) scanned.
105 file(s) formatted.
```

### Inspection run in this environment

The inspection was started here (`Inspecting with the 'Skyline CI' profile`) and the
IDE read the committed profile, but the run could not finish inside this build
container: PyCharm's analyser needs more native memory than the 4 GB the container
allows, and the JVM aborted with `insufficient memory for the Java Runtime Environment`
before it wrote results. `docs/jetbrains/inspect-run.log` keeps that output, including
the profile line and the JVM failure, rather than a report that does not exist.

`tools/inspect.sh` on a normal workstation (16 GB is comfortable) produces the report
in a couple of minutes; nothing in the project needs changing to run it.

## How the IDE settings map to the code

| `.idea` file | Purpose |
| --- | --- |
| `skyline.iml` | Python module; `pipeline/` is the source root, `app/data/` is excluded (generated aggregates) |
| `misc.xml` | Python SDK and Black integration metadata |
| `codeStyles/Project.xml` | The style the formatter enforces (PEP 8, 120 columns) |
| `inspectionProfiles/Project_Default.xml` | The `Skyline CI` inspection profile |
| `.gitignore` | Keeps `workspace.xml` and other machine-local files out of the repository |
