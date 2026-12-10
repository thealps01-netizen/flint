# Security

## Reporting a vulnerability

Please do not report security problems in public issues: a public report
tells attackers about the flaw before users have a fix.

Report it privately instead, on GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**. Only the
maintainers see the report. Say what an attacker could do, which version
you tested, and the steps that show it.

You will get an answer, and once a fix is out the report can be made
public with credit to you if you want it.

## Supported versions

Security fixes go into the latest release only. Flint updates itself, so
installing the latest release is the way to get a fix.

## What Flint touches

To judge an issue's reach: Flint searches file and folder names, never
file contents. With full indexing, a Windows service (`FlintIndexer`)
reads the NTFS file table under the Windows LocalSystem account;
everything else runs as the signed-in user. Updates are accepted only
when they carry a valid signature from the release key, checked against
the public key built into Flint. AI assistants reach Flint through
`flint-indexer mcp`, a read-only search over standard input and output
with no network access.
