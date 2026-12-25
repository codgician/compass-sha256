# Releases

## v1-compatibility

Records that pass `compass check` keep passing with every later 1.x release. New rules in 1.x only print notes. A change that would reject valid records raises the `version` in `compass.json` and the major release, and older CLIs refuse the new version with a clear error.

## moving-major-tag

`codgician/compass@v1` always points to the latest 1.x release. Repositories that need a fixed version pin a commit SHA.
