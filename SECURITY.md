# Security

Please report security problems privately, not in a public issue:
- GitHub: the **Security** tab of this repo, then **Report a vulnerability**, or
- email support@xreacher.com with "security" in the subject.

Most wanted: ways past the local bridge fence (a file tool reading a secret file or writing outside the start folder, a risky command running without the prompt when `xr config ask on` is set), leaks of the login key in `~/.xreacher`, and sandbox escapes in `sandboxd/`.

We aim to answer within a few days and credit you in the fix if you like. Please give us time to ship a fix before you publish.

The fence reads command text; it is not an OS sandbox (see the README). A shell command doing what it says is not a vulnerability.
