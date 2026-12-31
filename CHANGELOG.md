# SurrealSwitch 0.1.0

- Package the FreeSWITCH module with its matching Rust FFI and SQLite spool.
- Build for Debian 12 and 13 with FreeSWITCH 1.10.11 and 1.10.12 from source.
- Ship the read-only console and optional HEPv3 collector as Docker images.
- Include live monitoring, historical graph exploration, call investigation,
  incident comparisons, relationship analysis and redacted SIP ladders.
- Provide local runtime, installation, upgrade and rollback checks.

Existing deployments: apply the updated schemas before using new projections.
Old calls are not backfilled. SIP capture remains disabled unless Sofia and
the collector are explicitly configured. SIP observations are best effort.
