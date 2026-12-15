# Known errors

Errors you have already solved, one per line: `- error: <the error text> | fix: <what fixed it>`.
When a command's output shows one of these errors, Hippocampus reminds Claude of the fix (reference data, not an order).
Keep the error to its stable part (the message, not the timestamp). Numbers, paths and quotes are ignored when matching.
Sleep can propose new lines as [known-error] candidates; accepting one with `hippo candidates accept <id>` adds it here.

