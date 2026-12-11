# Each import path has one purpose

`spacefn` and each subpath (`spacefn/ui`, `spacefn/html`, `spacefn/errors`, `spacefn/platform`, `spacefn/testing`, …) export one area each, and no name is exported from two paths. The root `spacefn` is the server-side App API, not a superset of the subpaths: `Page` comes only from `spacefn/ui`, an error class only from `spacefn/errors`. An import line then says what a file uses, an editor's auto-import offers one path per name, and a client bundle never pulls in the server by importing a name the root re-exports.

## Considered options

- A root `spacefn` that re-exports everything, as a convenience: rejected; it makes the subpaths pointless, gives every name two spellings, and lets a client file import the server by accident.
