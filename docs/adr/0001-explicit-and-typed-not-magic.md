# Explicit and typed, never magic

spacefn takes Laravel's conventions but settles every disagreement between Laravel PHP, Go and Rust the same way: Go's "see every step" plus Rust's "the types do the work", never PHP's facades or hidden globals. File conventions with codegen stand in for Rust's attribute discovery, and the app's own visible files stand in for Go's `bootstrap/app.go`; codegen is the only hidden part.
